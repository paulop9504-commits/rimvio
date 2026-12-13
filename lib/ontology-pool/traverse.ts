import type {
  OntologyDefinition,
  OntologyGraphHighlight,
  OntologyRelationKind,
} from "@/lib/ontology-pool/types";

/** Agent ingress — relation traversal from seed entities (deterministic, no LLM). */
export function traverseOntology(
  def: OntologyDefinition,
  seedEntityIds: string[],
  maxDepth = 2,
  options?: { relationKinds?: OntologyRelationKind[] },
): { entityIds: string[]; relationIds: string[] } {
  const kindFilter = options?.relationKinds ? new Set(options.relationKinds) : null;
  const entityIds = new Set<string>();
  const relationIds = new Set<string>();
  let frontier = [...seedEntityIds];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const entityId of frontier) {
      entityIds.add(entityId);
      for (const rel of def.relations) {
        if (kindFilter && !kindFilter.has(rel.kind)) continue;
        if (rel.fromEntityId === entityId || rel.toEntityId === entityId) {
          relationIds.add(rel.id);
          const other = rel.fromEntityId === entityId ? rel.toEntityId : rel.fromEntityId;
          if (!entityIds.has(other)) next.push(other);
        }
      }
    }
    frontier = next;
  }

  return { entityIds: [...entityIds], relationIds: [...relationIds] };
}

/** Studio demo only — Agent uses resolver + traverse, not hardcoded seeds. */
export function highlightForDelayAnalysis(def: OntologyDefinition): OntologyGraphHighlight {
  const delayKinds: OntologyRelationKind[] = ["causes", "occurs_at", "requires", "produces", "owns"];
  const seeds = def.entities
    .filter((e) => /machine|order|event|factory|설비|주문/i.test(`${e.id} ${e.label}`))
    .map((e) => e.id);
  const walked = traverseOntology(def, seeds.slice(0, 2), 3, { relationKinds: delayKinds });
  return {
    ...walked,
    severity: "critical",
  };
}
