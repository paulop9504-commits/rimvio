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

/** Capability Need on a step — Discovery binds this to resourceId@version. */
export type StepCapabilityNeed = {
  intent: string;
  domain: string;
  needs: string[];
  preferredRoles: string[];
  requiredOutputs: string[];
};

export type CompositionStep = {
  stepId: string;
  /** Empty string when unbound — Discovery must fill before Runtime. */
  resourceId: string;
  /** Manifest version when bound; null when unbound. */
  resourceVersion?: string | null;
  resourceType: string;
  title: string;
  consumeMode: string;
  dependsOn: string[];
  inputMapping: IoMapping[];
  outputKeys: string[];
  /** Declared input keys expected before execute (Phase 1 contract). */
  inputContract?: string[];
  /** Declared output keys / artifact kinds (Phase 1 contract). */
  outputContract?: string[];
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
  /** Need expressed before Hub bind — never an invented Action id. */
  capabilityNeed?: StepCapabilityNeed;
  bindingStatus?: "unbound" | "bound" | "miss";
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
  /** Phase 1 — Intent snapshot used to build this graph (no Action ids). */
  intentSnapshot?: {
    goal: string;
    tasks: string[];
    needs: string[];
    outputs: string[];
    successCriteria: string[];
  };
  /** Phase 1 replan counter (max 1 in agent loop). */
  replanCount?: number;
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
