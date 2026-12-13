import type { OntologyDefinition, OntologyValidation } from "@/lib/ontology-pool/types";

export function validateOntology(def: OntologyDefinition): OntologyValidation {
  const checks: OntologyValidation["checks"] = [];
  const entityIds = new Set(def.entities.map((row) => row.id));

  checks.push({
    rule: "entities_non_empty",
    passed: def.entities.length > 0,
    detail: `entities=${def.entities.length}`,
  });

  for (const entity of def.entities) {
    const pk = entity.properties.filter((p) => p.role === "pk");
    checks.push({
      rule: `entity_pk:${entity.id}`,
      passed: pk.length === 1,
      detail: `pk count=${pk.length}`,
    });
  }

  for (const rel of def.relations) {
    checks.push({
      rule: `relation_endpoints:${rel.id}`,
      passed: entityIds.has(rel.fromEntityId) && entityIds.has(rel.toEntityId),
      detail: `${rel.fromEntityId} → ${rel.toEntityId}`,
    });
  }

  const failed = checks.some((c) => !c.passed);
  return { status: failed ? "fail" : "pass", checks, at: new Date().toISOString() };
}