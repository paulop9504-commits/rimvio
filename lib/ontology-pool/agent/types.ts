import type { OntologyGraphHighlight } from "@/lib/ontology-pool/types";
import type { ResourceRef } from "@/lib/resource-pools/types";

export type OntologyResolveResult = {
  ontologyId: string;
  ontologyVersion: string;
  goalSummary: string;
  seedEntityIds: string[];
  focusRelationKinds: string[];
  matchedEntityIds: string[];
  unmatchedTerms: string[];
  confidence: number;
};

export type PlanStepKind =
  | "intent"
  | "ontology_traverse"
  | "data_discover"
  | "formula_discover"
  | "action_discover"
  | "formula_execute"
  | "action_execute"
  | "verify"
  | "project";

export type PlanStepStatus = "pending" | "running" | "done" | "skipped" | "failed";

export type OntologyPlanStep = {
  id: string;
  kind: PlanStepKind;
  status: PlanStepStatus;
  detail: string;
  entityIds?: string[];
  resourceRefs?: ResourceRef[];
  missing?: string[];
  checks?: Array<{ rule: string; passed: boolean; detail: string }>;
};

export type OntologyAgentPlan = {
  planId: string;
  resolve: OntologyResolveResult;
  traverse: OntologyGraphHighlight;
  steps: OntologyPlanStep[];
};

export type OntologyPlanEvidenceRecord = {
  id: string;
  planId: string;
  createdAt: string;
  ontologyId: string;
  ontologyVersion: string;
  utterance: string;
  traverse: OntologyGraphHighlight;
  steps: OntologyPlanStep[];
  dataFactIds: string[];
  formulaEvidenceIds: string[];
  missing: string[];
  verified: boolean;
  projection: {
    causes: string[];
    impactedEntities: string[];
    dueRisk: string | null;
    recommendedActions: string[];
  };
};