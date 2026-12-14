export { MANUFACTURING_ONTOLOGY, getBuiltinOntology, listBuiltinOntologies } from "@/lib/ontology-pool/builtins";
export { getOntology, listOntologies, putOntology } from "@/lib/ontology-pool/store";
export { validateOntology } from "@/lib/ontology-pool/validate";
export { publishOntologyToHub } from "@/lib/ontology-pool/publish";
export { traverseOntology, highlightForDelayAnalysis } from "@/lib/ontology-pool/traverse";
export {
  createBlankEntity,
  createBlankRelation,
  deleteOntologyEntity,
  deleteOntologyRelation,
  moveOntologyEntity,
  upsertOntologyEntity,
  upsertOntologyRelation,
} from "@/lib/ontology-pool/mutate";
export type * from "@/lib/ontology-pool/types";

import { listBuiltinOntologies } from "@/lib/ontology-pool/builtins";
import { getOntology, putOntology } from "@/lib/ontology-pool/store";
import { putResource } from "@/lib/resource-pools/catalog";

export async function syncOntologyPassports(): Promise<void> {
  for (const def of listBuiltinOntologies()) {
    const existing = await getOntology(def.id);
    if (!existing) await putOntology(def);
    await putResource({
      id: def.id,
      version: def.version,
      pool: "ontology",
      name: def.name,
      description: def.description,
      purpose: def.purpose,
      category: "digital-ontology",
      creatorId: "rimvio",
      providerId: "rimvio-ontology-pool",
      license: "CC BY 4.0",
      verificationStatus: "trusted",
      permissions: ["ontology.read"],
      compatibility: ["agent@1", "studio@1"],
      usageCount: 0,
      updatedAt: new Date().toISOString(),
    });
  }
}