import { dataPoolRoot, getEntity } from "@/lib/data-pool/store";
import type { EntityRecord } from "@/lib/data-pool/types";
import { readdir } from "node:fs/promises";
import path from "node:path";

export async function listEntities(): Promise<EntityRecord[]> {
  const dir = path.join(dataPoolRoot(), "entities");
  let files: string[] = [];
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const out: EntityRecord[] = [];
  for (const file of files) {
    const entityId = decodeURIComponent(file.replace(/\.json$/, ""));
    const entity = await getEntity(entityId);
    if (entity?.id) out.push(entity);
  }
  return out;
}

/** Match entities mentioned in NL against Data Pool entity registry (no hardcoded tickers in Agent). */
export async function resolveEntitiesFromUtterance(utterance: string): Promise<EntityRecord[]> {
  const text = utterance.toLowerCase();
  const hits: EntityRecord[] = [];
  for (const entity of await listEntities()) {
    const needles = [entity.name, ...entity.aliases, ...Object.values(entity.identifiers)].map((value) =>
      value.toLowerCase(),
    );
    if (needles.some((needle) => needle.length >= 2 && text.includes(needle))) {
      hits.push(entity);
    }
  }
  return hits.sort((a, b) => a.name.localeCompare(b.name));
}