import type {
  OntologyDefinition,
  OntologyEntity,
  OntologyRelation,
  OntologyRelationKind,
} from "@/lib/ontology-pool/types";

function nowIso(): string {
  return new Date().toISOString();
}

function clearValidation(def: OntologyDefinition): OntologyDefinition {
  const { validation: _removed, ...rest } = def;
  return { ...rest, updatedAt: nowIso() };
}

export function moveOntologyEntity(
  def: OntologyDefinition,
  entityId: string,
  position: { x: number; y: number },
): OntologyDefinition {
  const entities = def.entities.map((row) =>
    row.id === entityId
      ? { ...row, position: { x: Math.round(position.x), y: Math.round(position.y) } }
      : row,
  );
  return clearValidation({ ...def, entities });
}

export function upsertOntologyEntity(
  def: OntologyDefinition,
  entity: OntologyEntity,
): OntologyDefinition {
  const exists = def.entities.some((row) => row.id === entity.id);
  const entities = exists
    ? def.entities.map((row) => (row.id === entity.id ? entity : row))
    : [...def.entities, entity];
  return clearValidation({ ...def, entities });
}

export function deleteOntologyEntity(def: OntologyDefinition, entityId: string): OntologyDefinition {
  return clearValidation({
    ...def,
    entities: def.entities.filter((row) => row.id !== entityId),
    relations: def.relations.filter(
      (rel) => rel.fromEntityId !== entityId && rel.toEntityId !== entityId,
    ),
  });
}

export function upsertOntologyRelation(
  def: OntologyDefinition,
  relation: OntologyRelation,
): OntologyDefinition {
  const entityIds = new Set(def.entities.map((row) => row.id));
  if (!entityIds.has(relation.fromEntityId) || !entityIds.has(relation.toEntityId)) {
    throw new Error("relation_endpoints_missing");
  }
  if (relation.fromEntityId === relation.toEntityId) {
    throw new Error("relation_self_loop_forbidden");
  }
  const exists = def.relations.some((row) => row.id === relation.id);
  const relations = exists
    ? def.relations.map((row) => (row.id === relation.id ? relation : row))
    : [...def.relations, relation];
  return clearValidation({ ...def, relations });
}

export function deleteOntologyRelation(def: OntologyDefinition, relationId: string): OntologyDefinition {
  return clearValidation({
    ...def,
    relations: def.relations.filter((row) => row.id !== relationId),
  });
}

export function createBlankEntity(label: string, position: { x: number; y: number }): OntologyEntity {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
  const id = slug || `entity_${Date.now().toString(36)}`;
  return {
    id,
    label: label.trim() || id,
    aliases: [],
    properties: [{ id: `${id}_id`, name: "id", dataType: "string", role: "pk" }],
    position,
    color: "#3f3f46",
  };
}

export function createBlankRelation(input: {
  fromEntityId: string;
  toEntityId: string;
  label: string;
  kind?: OntologyRelationKind;
}): OntologyRelation {
  const kind = input.kind ?? "custom";
  const id = `rel_${input.fromEntityId}_${input.toEntityId}_${Date.now().toString(36)}`;
  return {
    id,
    fromEntityId: input.fromEntityId,
    toEntityId: input.toEntityId,
    label: input.label.trim() || kind,
    kind,
  };
}
