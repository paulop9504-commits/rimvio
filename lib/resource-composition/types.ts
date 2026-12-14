/** Resource Composition Engine — separate from Discovery. No invented numeric results. */

export type RelationKind =
  | "requires"
  | "produces"
  | "compatible_with"
  | "alternative_to"
  | "validates"
  | "specializes";

export type IoMapping = {
  fromStepId: string | null;
  fromKey: string;
  toKey: string;
};

export type CompositionStep = {
  stepId: string;
  resourceId: string;
  resourceType: string;
  title: string;
  consumeMode: string;
  dependsOn: string[];
  inputMapping: IoMapping[];
  outputKeys: string[];
  runtime: string | null;
  permission: {
    requiresConfirmation: boolean;
    destructive: boolean;
    risk: "low" | "medium" | "high" | "critical" | null;
  };
  verification: string[];
  recovery: {
    allowRetry: boolean;
    alternativeResourceIds: string[];
  };
  parallelGroup: number;
  reason: string;
  /** Studio graph editor layout (optional). */
  position?: { x: number; y: number };
};

export type CompositionPlan = {
  planId: string;
  utterance: string;
  steps: CompositionStep[];
  notes: string[];
  schemaWarnings: string[];
  discoverySource: "postgres" | "files" | "action_registry" | "mixed";
};

export type CompositionValidation = {
  ok: boolean;
  errors: string[];
  topologicalOrder: string[];
};

export type CompositionEvidenceRecord = {
  id: string;
  planId: string;
  utterance: string;
  createdAt: string;
  finishedAt: string;
  status: "succeeded" | "failed" | "blocked";
  validationErrors: string[];
  stepResults: Array<{
    stepId: string;
    resourceId: string;
    status: "succeeded" | "failed" | "skipped" | "blocked";
    executionId: string | null;
    evidenceId: string | null;
    failureReason: string | null;
    usedAlternative: string | null;
  }>;
  notes: string[];
};
