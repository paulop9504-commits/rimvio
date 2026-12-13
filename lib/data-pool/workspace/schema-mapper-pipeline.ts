import { readFile } from "node:fs/promises";
import { getPackage, packageBlobPath, packageDataPath, putPackage } from "@/lib/data-pool/workspace/store";
import type { ColumnMappingRow, DataPackageRecord, SchemaMapperState } from "@/lib/data-pool/workspace/types";
import {
  appendMappingHistory,
  computeDataQuality,
  initSchemaMapper,
  requiredFieldsMapped,
  rowsToColumnMapping,
  suggestMappingsForHeaders,
} from "@/lib/data-pool/workspace/schema-mapper";
import { buildColumnStats, persistParsedRows, rowsToObjects } from "@/lib/data-pool/workspace/parse-csv";
import { parseXlsxBuffer } from "@/lib/data-pool/workspace/xlsx-parse";
import { runPackageValidation } from "@/lib/data-pool/workspace/validate";

function ensureMapper(pkg: DataPackageRecord): SchemaMapperState {
  if (!pkg.schemaMapper) throw new Error("schema mapper not initialized — parse package first");
  return pkg.schemaMapper;
}

export async function saveDraftMapping(
  packageId: string,
  input: { draftRows: ColumnMappingRow[]; actorId: string },
): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  const state = ensureMapper(pkg);
  state.draftRows = input.draftRows;
  state.mappingVersion += 1;
  state.lastSavedAt = new Date().toISOString();
  appendMappingHistory(state, {
    actorId: input.actorId,
    source: "manual",
    before: null,
    after: "draft_save",
    column: "*",
    reason: "user saved draft mapping",
  });
  state.autoMappingStatus = "needs_review";
  pkg.updatedAt = new Date().toISOString();
  await putPackage(pkg);
  return pkg;
}

export async function suggestMapping(
  packageId: string,
  input: { mode: "refresh_ai" | "remap_all"; actorId: string; preserveManual?: boolean },
): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg?.parsed) throw new Error("package not parsed");
  const state = ensureMapper(pkg);
  state.autoMappingStatus = "analyzing";
  await putPackage(pkg);

  const headers = pkg.parsed.columns.map((col) => col.name);
  const fresh = suggestMappingsForHeaders(headers);

  if (input.mode === "remap_all" || !input.preserveManual) {
    state.draftRows = fresh;
  } else {
    state.draftRows = headers.map((header) => {
      const existing = state.draftRows.find((row) => row.sourceColumn === header);
      if (existing?.source === "manual") return existing;
      return fresh.find((row) => row.sourceColumn === header) ?? existing ?? {
        sourceColumn: header,
        standardFieldId: null,
        unit: null,
        confidence: null,
        excluded: false,
        source: "none",
      };
    });
  }

  state.autoMappingStatus = state.draftRows.some((row) => row.standardFieldId) ? "suggested" : "needs_review";
  appendMappingHistory(state, {
    actorId: input.actorId,
    source: "ai",
    before: null,
    after: "ai_suggest",
    column: "*",
    reason: input.mode,
  });
  pkg.updatedAt = new Date().toISOString();
  await putPackage(pkg);
  return pkg;
}

export async function approveMapping(
  packageId: string,
  input: { approved: boolean; actorId: string },
): Promise<DataPackageRecord> {
  if (!input.approved) throw new Error("approval required");
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  const state = ensureMapper(pkg);

  const progress = requiredFieldsMapped(state.draftRows);
  const mappedCount = state.draftRows.filter((row) => !row.excluded && row.standardFieldId).length;
  if (mappedCount === 0) throw new Error("no mappings to approve");

  state.approvedRows = structuredClone(state.draftRows);
  state.approvedAt = new Date().toISOString();
  state.approvedBy = input.actorId;
  state.autoMappingStatus = "approved";
  pkg.columnMapping = rowsToColumnMapping(state.approvedRows);
  pkg.lifecycle = "mapped";
  pkg.history.push({
    at: new Date().toISOString(),
    lifecycle: "mapped",
    detail: `mapping approved mapped=${mappedCount}/${state.draftRows.length} required=${progress.complete}/${progress.total}`,
  });
  pkg.updatedAt = new Date().toISOString();
  await putPackage(pkg);
  return pkg;
}

export async function runSchemaValidation(packageId: string): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  const state = pkg.schemaMapper;
  if (state) {
    const rows = await loadRowsInternal(pkg);
    state.quality = computeDataQuality(
      pkg.parsed!.columns.map((c) => c.name),
      rows as Array<Record<string, string | number | null>>,
    );
    if (!pkg.columnMapping && state.draftRows.some((r) => r.standardFieldId)) {
      pkg.columnMapping = rowsToColumnMapping(state.draftRows);
    }
  }
  pkg.validation = runPackageValidation(pkg);
  if (pkg.validation.status === "pass") {
    pkg.lifecycle = "validated";
    pkg.history.push({
      at: new Date().toISOString(),
      lifecycle: "validated",
      detail: "schema validation pass",
    });
  }
  pkg.updatedAt = new Date().toISOString();
  await putPackage(pkg);
  return pkg;
}

async function loadRowsInternal(pkg: DataPackageRecord) {
  if (!pkg.parsed) return [];
  const raw = await readFile(packageDataPath(pkg.parsed.dataPath), "utf8");
  return JSON.parse(raw) as Record<string, string | number | null>[];
}

export async function switchSheet(packageId: string, sheetName: string): Promise<DataPackageRecord> {
  const pkg = await getPackage(packageId);
  if (!pkg) throw new Error("package not found");
  const ext = pkg.originalFileName.toLowerCase();
  if (!ext.endsWith(".xlsx")) throw new Error("sheet switch only for xlsx");

  const buffer = await readFile(packageBlobPath(pkg.blobPath));
  const parsed = parseXlsxBuffer(buffer, sheetName);
  if (parsed.warnings.length && parsed.headers.length === 0) {
    throw new Error(parsed.warnings.join("; "));
  }

  const columns = buildColumnStats(parsed.headers, parsed.rows);
  const objects = rowsToObjects(parsed.headers, parsed.rows);
  const dataRel = `${pkg.id}-${sheetName.replace(/[^\w.-]+/g, "_")}.json`;
  const { rowCount } = await persistParsedRows(packageDataPath(dataRel), objects);

  pkg.parsed = {
    ...pkg.parsed,
    columns,
    rowCount,
    dataPath: dataRel,
    sheets: {
      ...(pkg.parsed?.sheets ?? {}),
      [sheetName]: { dataPath: dataRel, columns, rowCount },
    },
  };

  const state = pkg.schemaMapper ?? initSchemaMapper(pkg, parsed.headers, parsed.sheetNames, sheetName);
  state.activeSheet = sheetName;
  state.sheetNames = parsed.sheetNames;
  if (!state.draftRows.length || state.autoMappingStatus === "not_started") {
    state.draftRows = suggestMappingsForHeaders(parsed.headers);
  }
  pkg.schemaMapper = state;
  state.quality = computeDataQuality(parsed.headers, objects);
  pkg.updatedAt = new Date().toISOString();
  await putPackage(pkg);
  return pkg;
}

export function initMapperAfterParse(pkg: DataPackageRecord, headers: string[], sheetNames: string[], activeSheet: string) {
  pkg.schemaMapper = initSchemaMapper(pkg, headers, sheetNames, activeSheet);
  return pkg;
}