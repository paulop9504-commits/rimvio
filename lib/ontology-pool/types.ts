/** Digital Ontology — Studio-authored; Hub-versioned; Agent-traversed. */

export type OntologyProperty = {
  id: string;
  name: string;
  dataType: "string" | "number" | "datetime" | "boolean" | "reference";
  role?: "pk";
};

export type OntologyEntity = {
  id: string;
  /** L1 display */
  label: string;
  /** Match utterance without Agent hardcoding entity ids */
  aliases?: string[];
  properties: OntologyProperty[];
  position: { x: number; y: number };
  color?: string;
};

export type OntologyRelationKind = "owns" | "produces" | "requires" | "causes" | "occurs_at" | "custom";

export type OntologyRelation = {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  label: string;
  kind: OntologyRelationKind;
};

export type OntologyValidation = {
  status: "pass" | "fail";
  checks: Array<{ rule: string; passed: boolean; detail: string }>;
  at: string;
};

export type OntologyDefinition = {
  id: string;
  version: string;
  name: string;
  description: string;
  purpose: string;
  entities: OntologyEntity[];
  relations: OntologyRelation[];
  projectId?: string;
  validation?: OntologyValidation;
  publishedResourceId?: string;
  createdAt: string;
  updatedAt: string;
};

/** Agent / results graph — highlight paths */
export type OntologyGraphHighlight = {
  entityIds: string[];
  relationIds: string[];
  severity?: "info" | "warn" | "critical";
};