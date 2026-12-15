/**
 * Software Registry — separate from Hub Action Registry.
 * File-backed under ACTION_PLATFORM_ROOT/software/
 */
import path from "node:path";
import { ensureDir, listChildDirs, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { SoftwareManifest } from "@/lib/action-platform/software/types";
import { CURATED_SOFTWARE_CATALOG } from "@/lib/action-platform/software/catalog";

function softwareRoot(): string {
  return path.join(platformRoot(), "software");
}

function entryDir(softwareId: string): string {
  return path.join(softwareRoot(), safeSegment(softwareId));
}

export async function publishSoftware(manifest: SoftwareManifest): Promise<void> {
  if (!manifest.softwareId || !manifest.name || !manifest.publisher) {
    throw new Error("softwareId, name, publisher required");
  }
  if (manifest.softwareId.startsWith("desktop.") || manifest.softwareId.includes("action")) {
    // soft guard — Action ids should not collide conceptually
  }
  const dir = entryDir(manifest.softwareId);
  await ensureDir(dir);
  await writeJson(path.join(dir, "manifest.json"), {
    ...manifest,
    publishedAt: new Date().toISOString(),
  });
}

export async function getSoftware(softwareId: string): Promise<SoftwareManifest | null> {
  const curated = CURATED_SOFTWARE_CATALOG.find((s) => s.softwareId === softwareId);
  if (curated) return structuredClone(curated);
  const raw = await readJson<SoftwareManifest>(path.join(entryDir(softwareId), "manifest.json"));
  return raw ?? null;
}

export async function listSoftwareRegistry(): Promise<SoftwareManifest[]> {
  await ensureDir(softwareRoot());
  const ids = await listChildDirs(softwareRoot());
  const out: SoftwareManifest[] = [];
  for (const id of ids) {
    const m = await readJson<SoftwareManifest>(path.join(softwareRoot(), id, "manifest.json"));
    if (m?.softwareId) out.push(m);
  }
  return out;
}

/** Seed curated catalog into local Software Registry (idempotent). */
export async function seedCuratedSoftwareRegistry(): Promise<{ count: number }> {
  for (const sw of CURATED_SOFTWARE_CATALOG) {
    await publishSoftware(sw);
  }
  return { count: CURATED_SOFTWARE_CATALOG.length };
}
