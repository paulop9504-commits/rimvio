import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { ensureDir, newId, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { UnifiedResourceRecord, UnifiedResourceType } from "@/lib/unified-resource/types";
import { defaultPayload } from "@/lib/unified-resource/types";

function rootDir(): string {
  return path.join(platformRoot(), "unified-resources");
}

function fileOf(id: string): string {
  return path.join(rootDir(), `${safeSegment(id)}.json`);
}

export async function createUnifiedResource(input: {
  creatorId: string;
  resourceType: UnifiedResourceType;
  title?: string;
}): Promise<UnifiedResourceRecord> {
  const now = new Date().toISOString();
  const resourceId = newId("ur");
  const record: UnifiedResourceRecord = {
    resourceId,
    creatorId: input.creatorId || "guest",
    resourceType: input.resourceType,
    title: input.title?.trim() || "Untitled",
    description: "",
    status: "draft",
    visibility: "private",
    version: "0.1.0",
    createdAt: now,
    updatedAt: now,
    validation: null,
    publishedPoolRef: null,
    payload: defaultPayload(input.resourceType),
    usageCount: 0,
  };
  await putUnifiedResource(record);
  return record;
}

export async function getUnifiedResource(id: string): Promise<UnifiedResourceRecord | null> {
  return readJson(fileOf(id));
}

export async function putUnifiedResource(record: UnifiedResourceRecord): Promise<void> {
  await ensureDir(rootDir());
  await writeJson(fileOf(record.resourceId), record);
  const { syncUnifiedResourceToPostgres } = await import("@/lib/hub-resource-db/sync");
  await syncUnifiedResourceToPostgres(record);
}

export async function listUnifiedResources(filter?: {
  creatorId?: string;
  type?: UnifiedResourceType;
  status?: UnifiedResourceRecord["status"];
}): Promise<UnifiedResourceRecord[]> {
  await ensureDir(rootDir());
  let names: string[] = [];
  try {
    names = await readdir(rootDir());
  } catch {
    return [];
  }
  const out: UnifiedResourceRecord[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const row = await readJson<UnifiedResourceRecord>(path.join(rootDir(), name));
    if (!row) continue;
    if (filter?.creatorId && row.creatorId !== filter.creatorId) continue;
    if (filter?.type && row.resourceType !== filter.type) continue;
    if (filter?.status && row.status !== filter.status) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteUnifiedResource(id: string): Promise<{ ok: boolean; reason?: string }> {
  const row = await getUnifiedResource(id);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status === "published") return { ok: false, reason: "published_requires_archive" };
  await rm(fileOf(id), { force: true });
  return { ok: true };
}
