import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";
import path from "node:path";

function root(): string {
  return path.join(platformRoot(), "ontology-pool", "definitions");
}

export async function putOntology(def: OntologyDefinition): Promise<void> {
  const dir = path.join(root(), safeSegment(def.id));
  await ensureDir(dir);
  await writeJson(path.join(dir, `${safeSegment(def.version)}.json`), def);
  await writeJson(path.join(dir, "latest.json"), def);
}

export async function getOntology(id: string, version?: string): Promise<OntologyDefinition | null> {
  if (version) {
    return readJson(path.join(root(), safeSegment(id), `${safeSegment(version)}.json`));
  }
  return readJson(path.join(root(), safeSegment(id), "latest.json"));
}

export async function listOntologies(): Promise<OntologyDefinition[]> {
  const { listChildDirs } = await import("@/lib/action-platform/store");
  const ids = await listChildDirs(root());
  const out: OntologyDefinition[] = [];
  for (const id of ids) {
    const latest = await readJson<OntologyDefinition>(path.join(root(), id, "latest.json"));
    if (latest) out.push(latest);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}