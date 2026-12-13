import { putResource } from "@/lib/resource-pools/catalog";
import type { ResourcePassport } from "@/lib/resource-pools/types";
import { putOntology } from "@/lib/ontology-pool/store";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";
import { validateOntology } from "@/lib/ontology-pool/validate";

export async function publishOntologyToHub(
  def: OntologyDefinition,
  input: { approved: boolean; actorId: string },
): Promise<OntologyDefinition> {
  if (!input.approved) throw new Error("publish requires approval");

  const validation = validateOntology(def);
  def.validation = validation;
  if (validation.status !== "pass") throw new Error("ontology validation must pass before publish");

  const passport: ResourcePassport = {
    id: def.id,
    version: def.version,
    pool: "ontology",
    name: def.name,
    description: def.description,
    purpose: def.purpose,
    category: "digital-ontology",
    creatorId: input.actorId,
    providerId: "rimvio-ontology-pool",
    license: "CC BY 4.0",
    verificationStatus: "trusted",
    permissions: ["ontology.read"],
    compatibility: ["agent@1", "studio@1"],
    usageCount: 0,
    updatedAt: new Date().toISOString(),
    inputSchema: {
      type: "object",
      properties: {
        entities: { type: "array" },
        relations: { type: "array" },
      },
    },
    outputSchema: { type: "object", description: "Traversal graph for Agent projection" },
  };

  await putResource(passport);
  def.publishedResourceId = `${def.id}@${def.version}`;
  def.updatedAt = new Date().toISOString();
  await putOntology(def);
  return def;
}