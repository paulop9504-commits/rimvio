/**
 * Phase 13 — Action Intelligence & Dynamic Composition.
 * NL goal → discover → trust-rank → deps → plan → validate → Phase 9 execute → Phase 10 recover → verify.
 */

export type GoalUnderstanding = {
  goal: string;
  intent: string;
  domain: string | null;
  requiredCapabilities: string[];
  knownInputs: Record<string, unknown>;
  clarifyingQuestions: string[];
  inventedForbidden: true;
};

export type DiscoveredAction = {
  actionId: string;
  version: string;
  name: string;
  scoreHint: number;
  matchReasons: string[];
  capabilities: string[];
  inputKeys: string[];
  outputKeys: string[];
  runtime: string;
  harness: string | null;
  network?: NetworkListingInfo | null;
};

/** Hub network listing facts (Phase 14). Absent = the Action is not network supply (legacy / built-in). */
export type NetworkListingInfo = {
  listed: boolean;
  allowed: boolean;
  code?: string;
  reason?: string;
  creatorId?: string;
  licenseKind?: string;
  free?: boolean;
  priceDisplay?: string;
  minMinor?: number;
  maxMinor?: number;
  currency?: string | null;
  pricePlanId?: string | null;
};

export type RankedAction = DiscoveredAction & {
  network?: NetworkListingInfo | null;
  trustScore: number | null;
  securityVerdict: string | null;
  governanceState: string | null;
  selectionReason: string;
  excluded: boolean;
  excludeReason: string | null;
};

export type CompositionNode = {
  id: string;
  actionId: string;
  version: string;
  dependsOn: string[];
  inputMapping: Record<string, string>;
  parallelGroup: string | null;
  estimatedMs: number;
  measuredMs: number | null;
};

export type CompositionPlan = {
  id: string;
  goal: string;
  nodes: CompositionNode[];
  alternatives: Array<{ actionId: string; insteadOf: string; reason: string }>;
  permissions: string[];
  clarifyingQuestions: string[];
  validation: { ok: boolean; issues: string[] };
  createdAt: string;
};

export type ReplanDecision =
  | "RETRY"
  | "REPLACE_ACTION"
  | "REBUILD_PLAN"
  | "USE_FALLBACK"
  | "REQUEST_APPROVAL"
  | "STOP_AND_REPORT";

export type CompositionRunStatus =
  | "queued"
  | "planning"
  | "awaiting_clarification"
  | "awaiting_approval"
  | "executing"
  | "recovering"
  | "verifying"
  | "completed"
  | "failed"
  | "cancelled";

/** What a node will cost, computed server-side from the active price plan. */
export type RunCostLine = {
  nodeId: string;
  actionId: string;
  version: string;
  free: boolean;
  display: string;
  minMinor: number;
  maxMinor: number;
  amountMinor: number;
  currency: string | null;
  pricePlanId: string | null;
  licenseKind: string | null;
};

export type CompositionRunNetwork = {
  costs: RunCostLine[];
  /** nodeId -> run approval id (created by the user, bound to a price plan). */
  approvals: Record<string, string>;
  awaiting: Array<{ nodeId: string; actionId: string; reason: string; display: string; pricePlanId: string | null }>;
};

export type CompositionRun = {
  network?: CompositionRunNetwork;
  id: string;
  projectId: string;
  /** Owner (Supabase auth user) when known — drives RLS owner-read. */
  userId?: string | null;
  goal: string;
  understanding: GoalUnderstanding | null;
  ranked: RankedAction[];
  plan: CompositionPlan | null;
  status: CompositionRunStatus;
  stepResults: Array<{
    nodeId: string;
    actionId: string;
    ok: boolean;
    /** true = fixture data (real runtime, simulated data). Never counted as live success. */
    mock: boolean;
    message: string;
    evidenceRefs: string[];
    executionId?: string;
    /** Phase 14: usage attribution of this step (null/absent for non-network Actions). */
    usage?: { usageId: string; billable: boolean; amountMinor: number; currency: string; chargeStatus: string | null; providerMode: string | null; replayed: boolean };
    durationMs?: number;
    attempts?: number;
    /** Runtime output of a verified step — feeds downstream nodes and resume. */
    output?: Record<string, unknown>;
  }>;
  /** Human gate — Studio never auto-approves destructive/confirmation steps. */
  approval?: { required: boolean; reasons: string[]; approvedAt: string | null; approvedBy: string | null };
  replanLog: Array<{ at: string; decision: ReplanDecision; reason: string }>;
  finalVerification: { ok: boolean; detail: string } | null;
  message: string;
  createdAt: string;
  updatedAt: string;
};
