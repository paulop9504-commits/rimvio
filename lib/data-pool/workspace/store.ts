import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DataPackageRecord } from "@/lib/data-pool/workspace/types";
import { dataPoolRoot, newDataId, safeFileId } from "@/lib/data-pool/store";

function workspaceRoot(): string {
  return path.join(dataPoolRoot(), "workspace");
}

export function packageBlobPath(relative: string): string {
  return path.join(workspaceRoot(), "blobs", relative);
}

export function packageDataPath(relative: string): string {
  return path.join(workspaceRoot(), "parsed", relative);
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

export async function putPackage(record: DataPackageRecord): Promise<void> {
  const file = path.join(workspaceRoot(), "packages", `${safeFileId(record.id)}.json`);
  await ensureDir(path.dirname(file));
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

export async function getPackage(id: string): Promise<DataPackageRecord | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot(), "packages", `${safeFileId(id)}.json`), "utf8");
    return JSON.parse(raw) as DataPackageRecord;
  } catch {
    return null;
  }
}

export async function listPackages(ownerId?: string): Promise<DataPackageRecord[]> {
  const dir = path.join(workspaceRoot(), "packages");
  let files: string[] = [];
  try {
    const { readdir } = await import("node:fs/promises");
    files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const out: DataPackageRecord[] = [];
  for (const file of files) {
    const id = decodeURIComponent(file.replace(/\.json$/, ""));
    const row = await getPackage(id);
    if (row && (!ownerId || row.ownerId === ownerId)) out.push(row);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function newPackageId(): string {
  return newDataId("pkg");
}