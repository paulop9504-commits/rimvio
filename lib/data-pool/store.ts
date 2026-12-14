import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  CanonicalFact,
  DataContribution,
  DataHistoryEvent,
  DataObservation,
  DataSourceRecord,
  DataValidation,
  DerivedFact,
  EntityRecord,
  MetricDefinition,
  RawIngest,
  SourceDocument,
} from "@/lib/data-pool/types";
import { writeOnceFile, writeOnceJson } from "@/lib/data-pool/write-once";

export function dataPoolRoot(): string {
  const override = process.env.DATA_POOL_ROOT;
  return override ? path.resolve(override) : path.join(process.cwd(), "data", "data-pool");
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function sha256Of(value: unknown): string {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return createHash("sha256").update(raw).digest("hex");
}

export function newDataId(prefix: string): string {
  return `${prefix}_${createHash("sha1").update(`${Date.now()}-${Math.random()}`).digest("hex").slice(0, 12)}`;
}

/** Windows-safe file segment (entity ids may contain `:`). */
export function safeFileId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]+/g, "_");
}

function dir(...parts: string[]): string {
  return path.join(dataPoolRoot(), ...parts);
}

export async function putEntity(entity: EntityRecord): Promise<void> {
  await writeJson(dir("entities", `${safeFileId(entity.id)}.json`), entity);
}

export async function getEntity(id: string): Promise<EntityRecord | null> {
  return readJson(dir("entities", `${safeFileId(id)}.json`));
}

export async function findEntityByNameOrAlias(name: string): Promise<EntityRecord | null> {
  const { readdir } = await import("node:fs/promises");
  let files: string[] = [];
  try {
    files = await readdir(dir("entities"));
  } catch {
    return null;
  }
  const needle = name.trim().toLowerCase();
  for (const file of files) {
    const entity = await readJson<EntityRecord>(dir("entities", file));
    if (!entity) continue;
    if (entity.name.toLowerCase() === needle) return entity;
    if (entity.aliases.some((alias) => alias.toLowerCase() === needle)) return entity;
    if (Object.values(entity.identifiers).some((value) => value.toLowerCase() === needle)) return entity;
  }
  return null;
}

export async function putMetric(metric: MetricDefinition): Promise<void> {
  await writeJson(dir("metrics", `${safeFileId(metric.id)}.json`), metric);
}

export async function getMetric(id: string): Promise<MetricDefinition | null> {
  return readJson(dir("metrics", `${safeFileId(id)}.json`));
}

export async function putSource(source: DataSourceRecord): Promise<void> {
  await writeJson(dir("sources", `${safeFileId(source.id)}.json`), source);
}

export async function getSource(id: string): Promise<DataSourceRecord | null> {
  return readJson(dir("sources", `${safeFileId(id)}.json`));
}

export async function putDocument(doc: SourceDocument, bytes?: Buffer): Promise<void> {
  await writeJson(dir("documents", `${safeFileId(doc.id)}.json`), doc);
  if (bytes) {
    const abs = path.join(dataPoolRoot(), doc.storagePath);
    // Original bytes are write-once — never replace an existing blob.
    await writeOnceFile(abs, bytes);
  }
}

/** Immutable Raw layer — re-writing the same raw id is a law violation. */
export async function putRawIngest(raw: RawIngest): Promise<void> {
  await writeOnceJson(dir("raw", `${safeFileId(raw.id)}.json`), raw);
}

export async function getRawIngest(id: string): Promise<RawIngest | null> {
  return readJson(dir("raw", `${safeFileId(id)}.json`));
}

export async function putObservation(obs: DataObservation): Promise<void> {
  await writeJson(dir("observations", `${safeFileId(obs.id)}.json`), obs);
}

export async function getObservation(id: string): Promise<DataObservation | null> {
  return readJson(dir("observations", `${safeFileId(id)}.json`));
}

export async function listObservations(filter?: {
  entityId?: string;
  metricId?: string;
  period?: string | null;
}): Promise<DataObservation[]> {
  const { readdir } = await import("node:fs/promises");
  let files: string[] = [];
  try {
    files = await readdir(dir("observations"));
  } catch {
    return [];
  }
  const out: DataObservation[] = [];
  for (const file of files) {
    const obs = await readJson<DataObservation>(dir("observations", file));
    if (!obs) continue;
    if (filter?.entityId && obs.entityId !== filter.entityId) continue;
    if (filter?.metricId && obs.metricId !== filter.metricId) continue;
    if (filter?.period !== undefined && obs.period !== filter.period) continue;
    out.push(obs);
  }
  return out;
}

export async function putValidation(row: DataValidation): Promise<void> {
  await writeJson(dir("validations", `${safeFileId(row.id)}.json`), row);
}

export async function putCanonicalFact(fact: CanonicalFact): Promise<void> {
  await writeJson(dir("canonical", `${safeFileId(fact.id)}.json`), fact);
  const key = safeFileId(
    [fact.entityId, fact.metricId, fact.period ?? "point", fact.accountingBasis, fact.unit].join("__"),
  );
  await writeJson(dir("canonical", "by-key", `${key}.json`), { latestId: fact.id, version: fact.version });
}

export async function getCanonicalFact(id: string): Promise<CanonicalFact | null> {
  return readJson(dir("canonical", `${safeFileId(id)}.json`));
}

export async function listCanonicalFacts(filter?: {
  entityId?: string;
  metricIds?: string[];
  period?: string;
}): Promise<CanonicalFact[]> {
  const { readdir } = await import("node:fs/promises");
  let files: string[] = [];
  try {
    files = (await readdir(dir("canonical"))).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const out: CanonicalFact[] = [];
  for (const file of files) {
    const fact = await readJson<CanonicalFact>(dir("canonical", file));
    if (!fact?.id || fact.verification !== "verified") continue;
    if (fact.supersededBy) continue;
    if (filter?.entityId && fact.entityId !== filter.entityId) continue;
    if (filter?.metricIds && !filter.metricIds.includes(fact.metricId)) continue;
    if (filter?.period && fact.period !== filter.period) continue;
    out.push(fact);
  }
  return out;
}

export async function putDerivedFact(fact: DerivedFact): Promise<void> {
  await writeJson(dir("derived", `${safeFileId(fact.id)}.json`), fact);
}

export async function listDerivedFacts(filter?: { entityId?: string; metricIds?: string[] }): Promise<DerivedFact[]> {
  const { readdir } = await import("node:fs/promises");
  let files: string[] = [];
  try {
    files = await readdir(dir("derived"));
  } catch {
    return [];
  }
  const out: DerivedFact[] = [];
  for (const file of files) {
    const fact = await readJson<DerivedFact>(dir("derived", file));
    if (!fact) continue;
    if (filter?.entityId && fact.entityId !== filter.entityId) continue;
    if (filter?.metricIds && !filter.metricIds.includes(fact.metricId)) continue;
    out.push(fact);
  }
  return out;
}

export async function appendHistory(event: DataHistoryEvent): Promise<void> {
  await writeJson(dir("history", `${safeFileId(event.id)}.json`), event);
}

export async function putContribution(row: DataContribution): Promise<void> {
  await writeJson(dir("contributions", `${safeFileId(row.id)}.json`), row);
}
