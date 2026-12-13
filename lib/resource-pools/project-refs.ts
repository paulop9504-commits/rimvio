import path from "node:path";
import { listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import { resolveRef } from "@/lib/resource-pools/catalog";
import type { ProjectResourceManifest, ResourcePassport, ResourceRef } from "@/lib/resource-pools/types";
import { refKey } from "@/lib/resource-pools/types";
import { platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";

export const RESOURCES_MANIFEST_PATH = "rimvio.resources.json";

function emptyManifest(): ProjectResourceManifest {
  return { version: 1, resources: [], updatedAt: new Date().toISOString() };
}

export async function readProjectResourceManifest(projectId: string): Promise<ProjectResourceManifest> {
  const files = await listProjectFiles(projectId);
  const hit = files.find((file) => file.path === RESOURCES_MANIFEST_PATH);
  if (!hit) return emptyManifest();
  try {
    const parsed = JSON.parse(hit.contents) as ProjectResourceManifest;
    if (parsed.version !== 1 || !Array.isArray(parsed.resources)) return emptyManifest();
    return parsed;
  } catch {
    return emptyManifest();
  }
}

export async function writeProjectResourceManifest(
  projectId: string,
  manifest: ProjectResourceManifest,
): Promise<ProjectResourceManifest> {
  const next: ProjectResourceManifest = {
    version: 1,
    resources: manifest.resources,
    updatedAt: new Date().toISOString(),
  };
  await writeProjectFile(projectId, RESOURCES_MANIFEST_PATH, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export async function attachProjectResource(
  projectId: string,
  ref: ResourceRef,
): Promise<{ manifest: ProjectResourceManifest; resource: ResourcePassport }> {
  const resource = await resolveRef(ref);
  if (!resource) throw new Error(`Hub resource not found: ${refKey(ref)}`);
  const manifest = await readProjectResourceManifest(projectId);
  const without = manifest.resources.filter(
    (row) => !(row.pool === ref.pool && row.id === ref.id),
  );
  without.push({ pool: ref.pool, id: ref.id, version: ref.version });
  const saved = await writeProjectResourceManifest(projectId, { ...manifest, resources: without });
  return { manifest: saved, resource };
}

export async function detachProjectResource(projectId: string, ref: ResourceRef): Promise<ProjectResourceManifest> {
  const manifest = await readProjectResourceManifest(projectId);
  const resources = manifest.resources.filter(
    (row) => !(row.pool === ref.pool && row.id === ref.id && row.version === ref.version),
  );
  return writeProjectResourceManifest(projectId, { ...manifest, resources });
}

export async function listAttachedResources(projectId: string): Promise<ResourcePassport[]> {
  const manifest = await readProjectResourceManifest(projectId);
  const out: ResourcePassport[] = [];
  for (const ref of manifest.resources) {
    const resource = await resolveRef(ref);
    if (resource) out.push(resource);
  }
  return out;
}

/** Optional Hub index of which projects reference a resource (usage rollup helper). */
export async function recordResourceUsage(ref: ResourceRef, projectId: string): Promise<void> {
  const file = path.join(
    platformRoot(),
    "resource-pools",
    "_usage",
    safeSegment(ref.pool),
    `${safeSegment(ref.id)}__${safeSegment(ref.version)}.json`,
  );
  const prev = (await readJson<{ projects: string[] }>(file)) ?? { projects: [] };
  if (!prev.projects.includes(projectId)) prev.projects.push(projectId);
  await writeJson(file, prev);
}
