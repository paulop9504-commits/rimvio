import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ingestObservation } from "@/lib/data-pool/ingest";
import { getEntity, putEntity, putMetric, putSource } from "@/lib/data-pool/store";
import { verifyObservationCluster } from "@/lib/data-pool/verify";
import { listObservations } from "@/lib/data-pool/store";
import { writeOnceFile } from "@/lib/data-pool/write-once";
import {
  buildColumnStats,
  parseCsvText,
  persistParsedRows,
  rowsToObjects,
} from "@/lib/data-pool/workspace/parse-csv";
import { parseXlsxBuffer } from "@/lib/data-pool/workspace/xlsx-parse";
import { initMapperAfterParse } from "@/lib/data-pool/workspace/schema-mapper-pipeline";
import { computeDataQuality } from "@/lib/data-pool/workspace/schema-mapper";
import {
  getPackage,
  listPackages,
  newPackageId,
  packageBlobPath,
  packageDataPath,
  putPackage,
} from "@/lib/data-pool/workspace/store";
import type { DataGridPage, DataGridRow, DataPackageRecord } from "@/lib/data-pool/workspace/types";
import { runPackageValidation } from "@/lib/data-pool/workspace/validate";
import { putResource } from "@/lib/resource-pools/catalog";
import type { ResourcePassport } from "@/lib/resource-pools/types";
import { ensureDir } from "@/lib/action-platform/store";

function appendHistory(
  pkg: DataPackageRecord,
  lifecycle: DataPackageRecord["lifecycle"],
  detail: string,
): void {
  pkg.history.push({ at: new Date().toISOString(), lifecycle, detail });
  pkg.lifecycle = lifecycle;
  pkg.updatedAt = new Date().toISOString();
}

export async function uploadPackage(input: {
  ownerId: string;
  fileName: string;
  contentType: string;
  bytes: Buffer;
  license?: string;
  sourceLabel?: string;
}): Promise<DataPackageRecord> {
  await ensureDir(path.dirname(packageBlobPath("x")));
  const id = newPackageId();
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const blobRel = `${id}-${input.fileName.replace(/[^\w.\-]+/g, "_")}`;
  const blobAbs = packageBlobPath(blobRel);
  // Original upload bytes are immutable — parse/map write to parsed/, never blobs/.
  await writeOnceFile(blobAbs, input.bytes);

  const now = new Date().toISOString();
  const record: DataPackageRecord = {
    id,
    name: input.fileName.replace(/\.[^.]+$/, ""),
    version: "0.1.0",
    ownerId: input.ownerId,
    lifecycle: "uploaded",
    originalFileName: input.fileName,
    contentType: input.contentType,
    blobPath: blobRel,
    sha256,
    byteLength: input.bytes.length,
    license: input.license ?? null,
    sourceLabel: input.sourceLabel ?? null,
    history: [{ at: now, lifecycle: "uploaded", detail: `uploaded ${input.fileName}` }],
    createdAt: now,
    updatedAt: now,
  };
  await putPackage(record);
  return record;
}

export async function parsePackage(packageId: string): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");

  const ext = path.extname(pkg.originalFileName).toLowerCase();
  let headers: string[] = [];
  let rows: string[][] = [];
  let sheetNames: string[] = ["Sheet1"];
  let activeSheet = "Sheet1";
  const parseWarnings: string[] = [];

  if (ext === ".csv") {
    const text = await readFile(packageBlobPath(pkg.blobPath), "utf8");
    const parsed = parseCsvText(text);
    headers = parsed.headers;
    rows = parsed.rows;
  } else if (ext === ".xlsx") {
    const buffer = await readFile(packageBlobPath(pkg.blobPath));
    const xlsx = parseXlsxBuffer(buffer);
    if (xlsx.headers.length === 0) {
      throw new Error(`xlsx parse failed: ${xlsx.warnings.join(", ") || "empty sheet"}`);
    }
    headers = xlsx.headers;
    rows = xlsx.rows;
    sheetNames = xlsx.sheetNames;
    activeSheet = xlsx.activeSheet;
    parseWarnings.push(...xlsx.warnings);
  } else {
    throw new Error(`unsupported format ${ext} — original preserved`);
  }

  const columns = buildColumnStats(headers, rows);
  const objects = rowsToObjects(headers, rows);
  const dataRel = `${pkg.id}.json`;
  const { rowCount } = await persistParsedRows(packageDataPath(dataRel), objects);

  pkg.parsed = {
    columns,
    rowCount,
    dataPath: dataRel,
    sheets: { [activeSheet]: { dataPath: dataRel, columns, rowCount } },
  };
  initMapperAfterParse(pkg, headers, sheetNames, activeSheet);
  if (pkg.schemaMapper) {
    pkg.schemaMapper.quality = computeDataQuality(headers, objects);
    pkg.schemaMapper.autoMappingStatus = "suggested";
  }
  appendHistory(
    pkg,
    "parsed",
    `parsed ${rowCount} rows, ${columns.length} columns${parseWarnings.length ? ` warnings=${parseWarnings.join(";")}` : ""}`,
  );
  await putPackage(pkg);
  return pkg;
}

export function suggestColumnMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const rules: Array<{ re: RegExp; field: string }> = [
    { re: /entity|종목|티커|code/i, field: "entity_id" },
    { re: /metric|지표/i, field: "metric_id" },
    { re: /^value$|값|amount/i, field: "value" },
    { re: /unit|단위/i, field: "unit" },
    { re: /period|기간|분기/i, field: "period" },
    { re: /close|종가|price/i, field: "value" },
  ];
  for (const header of headers) {
    const hit = rules.find((rule) => rule.re.test(header));
    if (hit) mapping[header] = hit.field;
  }
  return mapping;
}

export async function applyMapping(packageId: string, columnMapping: Record<string, string>): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  if (!pkg.parsed) throw new Error("package not parsed");
  pkg.columnMapping = columnMapping;
  appendHistory(pkg, "mapped", `mapped ${Object.keys(columnMapping).length} columns`);
  await putPackage(pkg);
  return pkg;
}

export async function validatePackage(packageId: string): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  if (pkg.lifecycle === "parsed" && pkg.columnMapping) {
    appendHistory(pkg, "mapped", "auto-step before validate");
  }
  pkg.validation = runPackageValidation(pkg);
  if (pkg.validation.status === "pass") {
    appendHistory(pkg, "validated", "structural validation pass");
  } else {
    pkg.history.push({
      at: new Date().toISOString(),
      lifecycle: pkg.lifecycle,
      detail: `validation fail: ${pkg.validation.checks.filter((c) => !c.passed).map((c) => c.rule).join(", ")}`,
    });
    pkg.updatedAt = new Date().toISOString();
  }
  await putPackage(pkg);
  return pkg;
}

async function loadRows(pkg: DataPackageRecord): Promise<DataGridRow[]> {
  if (!pkg.parsed) return [];
  const raw = await readFile(packageDataPath(pkg.parsed.dataPath), "utf8");
  return JSON.parse(raw) as DataGridRow[];
}

export async function readGridPage(
  packageId: string,
  options: { page?: number; pageSize?: number; search?: string; sortColumn?: string; sortDir?: "asc" | "desc" },
): Promise<DataGridPage> {
  const pkg = await getPackage(packageId);
  if (!pkg?.parsed) throw new Error("package not ready for grid");

  let rows = await loadRows(pkg);
  const search = options.search?.trim().toLowerCase();
  if (search) {
    rows = rows.filter((row) =>
      Object.values(row).some((value) => String(value ?? "").toLowerCase().includes(search)),
    );
  }
  if (options.sortColumn) {
    const col = options.sortColumn;
    const dir = options.sortDir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const av = a[col];
      const bv = b[col];
      if (av === bv) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return av > bv ? dir : -dir;
    });
  }

  const pageSize = Math.min(200, Math.max(10, options.pageSize ?? 50));
  const page = Math.max(1, options.page ?? 1);
  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const slice = rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    columns: pkg.parsed.columns,
    rows: slice,
    page,
    pageSize,
    totalRows,
    totalPages,
  };
}

export async function canonicalizePackage(
  packageId: string,
  input: { approved: boolean; actorId: string },
): Promise<DataPackageRecord> {
  if (!input.approved) throw new Error("canonicalize requires explicit approval");
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  if (pkg.validation?.status !== "pass") throw new Error("validate must pass before canonicalize");
  if (!pkg.columnMapping) throw new Error("mapping required");

  const sourceId = `src_upload_${pkg.id}`;
  await putSource({
    id: sourceId,
    name: pkg.sourceLabel ?? pkg.name,
    kind: "import_file",
    citesSourceId: null,
    trustTier: "tertiary",
    creatorId: input.actorId,
    createdAt: new Date().toISOString(),
  });

  const rows = await loadRows(pkg);
  const observationIds: string[] = [];
  const mapping = pkg.columnMapping;

  for (const row of rows) {
    const pick = (field: string): string | number | null => {
      const entry = Object.entries(mapping).find(([, target]) => target === field);
      if (!entry) return null;
      const value = row[entry[0]];
      return value === undefined ? null : value;
    };
    const entityId = String(pick("entity_id") ?? "");
    const metricId = String(pick("metric_id") ?? "");
    const unit = String(pick("unit") ?? "");
    const valueRaw = pick("value");
    const periodRaw = pick("period");
    if (!entityId || !metricId || valueRaw === null || !unit) continue;
    const value = typeof valueRaw === "number" ? valueRaw : Number(valueRaw);
    if (!Number.isFinite(value)) continue;

    if (!(await getEntity(entityId))) {
      await putEntity({
        id: entityId,
        name: entityId,
        kind: "company",
        aliases: [],
        identifiers: {},
        createdAt: new Date().toISOString(),
      });
    }
    const { getMetric } = await import("@/lib/data-pool/store");
    if (!(await getMetric(metricId))) {
      await putMetric({
        id: metricId,
        name: metricId,
        description: `imported via workspace ${pkg.id}`,
        unit,
        valueKind: periodRaw ? "period_fixed" : "point_in_time",
        createdAt: new Date().toISOString(),
      });
    }

    const { observation } = await ingestObservation({
      sourceId,
      entityId,
      metricId,
      value,
      unit,
      period: periodRaw ? String(periodRaw) : undefined,
      publishedAt: new Date().toISOString(),
      rawPayload: {
        packageId: pkg.id,
        originalSha256: pkg.sha256,
        originalFileName: pkg.originalFileName,
        row,
      },
    });
    observationIds.push(observation.id);
    const cluster = await listObservations({ entityId, metricId, period: periodRaw ? String(periodRaw) : undefined });
    await verifyObservationCluster(cluster);
  }

  pkg.canonical = {
    observationIds,
    approvedAt: new Date().toISOString(),
    approvedBy: input.actorId,
  };
  appendHistory(pkg, "canonical", `ingested ${observationIds.length} observations (creator_upload — not auto-verified truth)`);
  await putPackage(pkg);
  return pkg;
}

export async function publishPackage(
  packageId: string,
  input: { approved: boolean; actorId: string; visibility: "private" | "shared" | "public" },
): Promise<DataPackageRecord> {
  if (!input.approved) throw new Error("publish requires explicit approval");
  if (input.visibility === "public" && !input.approved) {
    throw new Error("public publish requires approval");
  }
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  if (pkg.lifecycle !== "canonical" && !pkg.canonical) {
    throw new Error("canonicalize before publish");
  }

  const resourceId = `dataset.${pkg.id}`;
  const resourceVersion = pkg.version;
  const passport: ResourcePassport = {
    id: resourceId,
    version: resourceVersion,
    pool: "data",
    name: pkg.name,
    description: `Uploaded dataset ${pkg.originalFileName}`,
    purpose: "Studio Data Workspace package",
    creatorId: input.actorId,
    providerId: "rimvio-data-workspace",
    license: pkg.license ?? "unset",
    verificationStatus: pkg.validation?.status === "pass" ? "trusted" : "unverified",
    permissions: input.visibility === "public" ? ["hub:read"] : ["owner:read"],
    compatibility: ["data.workspace@1"],
    usageCount: 0,
    updatedAt: new Date().toISOString(),
    dataPoolRef: { packageId: pkg.id },
  };
  await putResource(passport);

  pkg.hubPublish = {
    resourceId,
    resourceVersion,
    visibility: input.visibility,
    approvedAt: new Date().toISOString(),
    approvedBy: input.actorId,
  };
  appendHistory(pkg, "published", `hub resource ${resourceId}@${resourceVersion} visibility=${input.visibility}`);
  await putPackage(pkg);
  return pkg;
}

export { listPackages, getPackage };