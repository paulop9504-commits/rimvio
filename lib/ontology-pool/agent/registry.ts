import { listBuiltinOntologies } from "@/lib/ontology-pool/builtins";
import { listOntologies } from "@/lib/ontology-pool/store";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";

/** Hub + file store — Agent never hardcodes ontology ids. */
export async function loadOntologyRegistry(): Promise<OntologyDefinition[]> {
  const stored = await listOntologies();
  const builtins = listBuiltinOntologies();
  const map = new Map<string, OntologyDefinition>();
  for (const row of builtins) map.set(row.id, row);
  for (const row of stored) {
    if (!map.has(row.id) || row.version >= (map.get(row.id)?.version ?? "")) {
      map.set(row.id, row);
    }
  }
  return [...map.values()];
}

export async function getOntologyFromRegistry(
  id: string,
  version?: string,
): Promise<OntologyDefinition | null> {
  const all = await loadOntologyRegistry();
  const hit = all.find((row) => row.id === id);
  if (!hit) return null;
  if (version && hit.version !== version) {
    return { ...hit, version };
  }
  return hit;
}