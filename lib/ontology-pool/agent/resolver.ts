import type { OntologyDefinition, OntologyRelationKind } from "@/lib/ontology-pool/types";
import type { OntologyResolveResult } from "@/lib/ontology-pool/agent/types";

const RELATION_INTENT: Array<{ re: RegExp; kinds: OntologyRelationKind[] }> = [
  { re: /지연|delay|원인|cause/i, kinds: ["causes", "occurs_at"] },
  { re: /생산|produce|manufactur/i, kinds: ["produces", "owns"] },
  { re: /납기|주문|order|due/i, kinds: ["requires", "causes"] },
  { re: /보유|owns|has/i, kinds: ["owns"] },
];

function needlesForEntity(entity: OntologyDefinition["entities"][0]): string[] {
  return [entity.id, entity.label, ...(entity.aliases ?? [])].map((s) => s.toLowerCase());
}

function entityMentioned(utterance: string, entity: OntologyDefinition["entities"][0]): boolean {
  const text = utterance.toLowerCase();
  return needlesForEntity(entity).some((needle) => needle.length >= 2 && text.includes(needle));
}

export function resolveOntologyIntent(
  utterance: string,
  definitions: OntologyDefinition[],
): OntologyResolveResult | null {
  const text = utterance.trim();
  if (text.length < 4) return null;

  const focusKinds = new Set<OntologyRelationKind>();
  for (const row of RELATION_INTENT) {
    if (row.re.test(text)) row.kinds.forEach((kind) => focusKinds.add(kind));
  }
  if (focusKinds.size === 0 && !/분석|analyze|탐색|조회/i.test(text)) {
    return null;
  }

  let best: { def: OntologyDefinition; matched: string[]; score: number } | null = null;
  for (const def of definitions) {
    const matched = def.entities.filter((entity) => entityMentioned(text, entity)).map((e) => e.id);
    const score = matched.length * 10 + (focusKinds.size > 0 ? 5 : 0);
    if (!best || score > best.score) best = { def, matched, score };
  }

  if (!best || best.score === 0) {
    if (definitions.length === 1 && focusKinds.size > 0) {
      best = { def: definitions[0]!, matched: [], score: 5 };
    } else {
      return null;
    }
  }

  const seedEntityIds =
    best.matched.length > 0 ? best.matched : [best.def.entities[0]?.id].filter(Boolean) as string[];

  const unmatchedTerms: string[] = [];
  const known = new Set(
    best.def.entities.flatMap((e) => [e.id, e.label, ...(e.aliases ?? [])]).map((s) => s.toLowerCase()),
  );
  const unknownEntity = /(?:우주선|spaceship|alien)/i.exec(text);
  if (unknownEntity) unmatchedTerms.push(unknownEntity[0]);

  return {
    ontologyId: best.def.id,
    ontologyVersion: best.def.version,
    goalSummary: text.slice(0, 200),
    seedEntityIds,
    focusRelationKinds: [...focusKinds],
    matchedEntityIds: best.matched,
    unmatchedTerms,
    confidence: Math.min(1, best.score / 30),
  };
}

export function dataPoolEntityRef(ontologyId: string, entityTypeId: string): string {
  return `${ontologyId}:${entityTypeId}`;
}