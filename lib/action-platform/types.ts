/** Action Standard — every Hub action must satisfy this shape. */

export type JsonSchema = {
  type: "object";
  required?: string[];
  properties: Record<
    string,
    { type: "string" | "number" | "boolean" | "array" | "object"; description?: string }
  >;
};

export type ActionStep =
  | {
      id: string;
      type: "emit_table";
      fixtureId: string;
      title: string;
    }
  | {
      id: string;
      type: "write_xlsx";
      from: string;
      filename: string;
    }
  | {
      id: string;
      /** Fixed graceful Windows shutdown — delay is Manifest-owned, never user shell text. */
      type: "windows_shutdown";
      delaySeconds: number;
    }
  | {
      id: string;
      type: "stock_brief";
      filename: string;
    }
  | {
      id: string;
      /** Execute a Runtime-registered handler for this Manifest's Action id. */
      type: "invoke_registered";
    }
  | {
      id: string;
      /**
       * Write a text file under ACTION_PLATFORM workspace sandbox only.
       * Path is Manifest-relative — never arbitrary OS paths from NL.
       */
      type: "write_workspace_file";
      /** Relative path under platform workspace/ (no ..). */
      relativePath: string;
      /** Input key holding file body (default: content). */
      fromInput?: string;
    };

export type ActionPermission = {
  id: string;
  label: string;
  scope: string;
  risk: "low" | "medium" | "high" | "critical";
  /** Destructive OS actions require explicit Agent confirm + Runtime approval. */
  destructive?: boolean;
  requiresConfirmation?: boolean;
};

export type VerificationRuleName =
  | "file_exists"
  | "output_schema"
  | "min_rows"
  | "columns"
  | "lowest_price"
  | "runtime_accepted"
  | "live_quotes"
  | "companies_covered";

export type RuntimeAdapterKind =
  | "fixture"
  | "api"
  | "browser"
  | "windows-local"
  /** macOS allowlisted FS + app open — not Accessibility UI Automation. */
  | "macos-local"
  /** Sandboxed workspace file I/O (no arbitrary OS paths). */
  | "file"
  /** Registered code handlers only — no free-form shell. */
  | "code";

/** Hub Manifest OS support — omit for adapter-based default (backward compatible). */
export type ActionPlatformTag = "windows" | "macos" | "cross-platform";

/**
 * Hub Action role tag — classifies job shape.
 * Resource type stays Action; role is metadata for Discovery / Composition.
 */
export type ActionRole =
  | "data_access"
  | "transform"
  | "compute"
  | "create"
  | "interact"
  | "verify"
  | "recover";

export type ActionIdempotency = "idempotent" | "conditionally_idempotent" | "non_idempotent" | "unknown";

export type ActionRetryPolicy =
  | "never"
  | "safe_retry"
  | "retry_after_verification"
  | "user_approval_required"
  | "recovery_only";

export type ActionExecutionPolicy = {
  idempotency: ActionIdempotency;
  retryPolicy: ActionRetryPolicy;
  sideEffectLevel: "none" | "local" | "external";
  /** What the runtime can actually promise. Unknown is not treated as exactly-once. */
  executionGuarantee: "at_most_once" | "at_least_once" | "effectively_once" | "unknown";
  /**
   * How long Runtime waits for this Action. OS pointer work needs longer than
   * the 30s fixture default. Absent keeps that default.
   */
  timeoutMs?: number;
};

export type ActionManifest = {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  intent: string;
  /** Role tag for Discovery ranking (optional — inferred when absent). */
  role?: ActionRole;
  /** Hub Discovery tags (lowercase slugs). Used with local bag-hash embedding. */
  tags: string[];
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  preconditions: string[];
  steps: ActionStep[];
  effects: string[];
  permissions: ActionPermission[];
  /**
   * OS support tags. When omitted, inferred from adapter
   * (windows-local→windows, macos-local→macos, else cross-platform).
   */
  platforms?: ActionPlatformTag[];
  runtimeRequirements: {
    adapter: RuntimeAdapterKind;
    network: boolean;
  };
  verification: { rules: VerificationRuleName[] };
  recovery: { strategy: string; maxAttempts: number };
  /**
   * How a failed attempt may be repeated. Absent = workflow uses the
   * resource-id side-effect rule. A declared policy is authoritative.
   */
  executionPolicy?: ActionExecutionPolicy;
  evidence: { required: Array<"artifact_sha256" | "output_schema" | "data_mode" | "runtime_result"> };
  dependencies: string[];
  metadata: {
    creatorId: string;
    dataMode: "fixture" | "live";
    fixtureReason?: string;
    testInput: Record<string, unknown>;
    minRows: number;
    /** Extra Discovery synonyms (not required). Prefer `tags` for capability routing. */
    discoverySynonyms?: string[];
    /** Trusted executor id from the registry. Not executable code. */
    executorId?: string;
  };
};

export type Cell = string | number;

export type TableData = {
  title: string;
  columns: string[];
  rows: Cell[][];
};

export type CheckResult = {
  rule: string;
  passed: boolean;
  detail: string;
};

/** Business outcome — distinct from "the Runtime process finished". */
export type ExecutionOutcome = "succeeded" | "partial" | "failed";

export type EvidenceRecord = {
  id: string;
  executionId: string;
  actionId: string;
  actionVersion: string;
  createdAt: string;
  finishedAt: string;
  runtime: { adapter: RuntimeAdapterKind; network: boolean };
  dataMode: "fixture" | "live";
  /** Redacted — secrets stripped. */
  input: Record<string, unknown>;
  /** Redacted — secrets stripped. */
  output: Record<string, unknown>;
  checks: CheckResult[];
  verified: boolean;
  outcome: ExecutionOutcome;
  failureReason: string | null;
  retried: boolean;
  recoveryAttempts: Array<{ attempt: number; reason: string }>;
  artifactSha256: string | null;
};

export type ExecutionRecord = {
  id: string;
  actionId: string;
  actionVersion: string;
  /** Process-level: succeeded only when verified; partial when ran but checks incomplete. */
  status: "succeeded" | "partial" | "failed";
  outcome: ExecutionOutcome;
  verified: boolean;
  dataMode: "fixture" | "live";
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  logs: string[];
  checks: CheckResult[];
  recoveryAttempts: Array<{ attempt: number; reason: string }>;
  evidenceId: string | null;
  artifactFileName: string | null;
  createdAt: string;
  finishedAt: string;
  creatorId: string;
  runtimeAdapter: RuntimeAdapterKind;
  failureReason: string | null;
  idempotencyKey: string | null;
};

export type PhaseStatus = "done" | "failed" | "skipped";

export type Phase = {
  id: string;
  label: string;
  status: PhaseStatus;
  detail: string;
};

export type ProductAgentRun = {
  id: string;
  utterance: string;
  status: "succeeded" | "failed";
  dataMode: "fixture" | "live" | "mixed" | "none";
  /** P0-4 — honest mode: fixture | dry_run | live | mixed | none | unsupported */
  executionMode?: "fixture" | "dry_run" | "live" | "mixed" | "none" | "unsupported";
  dryRun?: boolean;
  osActionRuntime?: string;
  executionStatus?: "succeeded" | "failed";
  verificationStatus?: "passed" | "failed" | "skipped" | "partial";
  limitations?: string[];
  /** Phase 2.1 Desktop contract (real | dry-run | fixture + operationStatus). */
  desktopContract?: {
    executionId: string;
    executionMode: "real" | "dry-run" | "fixture" | "mixed" | "none" | "unsupported";
    operationStatus: "completed" | "simulated" | "blocked" | "failed" | "partial";
    platform: string;
    runtime: string;
    actionId: string | null;
    actionIds: string[];
    output: Record<string, unknown> | null;
    evidence: string[];
    verificationStatus: "passed" | "failed" | "skipped" | "partial";
    dryRun: boolean;
    limitations: string[];
    message: string;
    completedForReal: boolean;
  };
  phases: Phase[];
  plan: Array<{ actionId: string; name: string; reason: string }>;
  executions: Array<{
    id: string;
    actionId: string;
    status: "succeeded" | "partial" | "failed";
    outcome: ExecutionOutcome;
    verified: boolean;
    dataMode: "fixture" | "live";
    output: Record<string, unknown>;
    checks: CheckResult[];
    evidenceId: string | null;
    failureReason: string | null;
  }>;
  artifacts: Array<{ executionId: string; fileName: string; href: string }>;
  evidenceIds: string[];
  /** ADR-045 — Hub Agent entered One Agent Runtime spine. */
  spineEntered?: boolean;
  spineContextEventId?: string;
  /** Phase 1 IntentPlan snapshot (Needs only — no Action ids). */
  intentPlan?: {
    goal: string;
    tasks: string[];
    needs: string[];
    outputs: string[];
    constraints: Record<string, string>;
    successCriteria: string[];
    preferredRoles: string[];
  };
  /** Phase 1 — agent-level replan ticks used (max 1). */
  replanCount?: number;
  /**
   * Phase 2.7 — package acquisition. Publication is not the user's task.
   * taskCompleted on this object is always false.
   */
  trustedAcquisition?: {
    decision: "reuse" | "published" | "already_published" | "gap" | "rejected";
    executorId: string | null;
    actionId: string | null;
    packageState: string;
    taskCompleted: false;
    message: string;
    liveAssertions: "not_run" | "passed" | "failed";
  };
  /**
   * Package publication, OS execution, and verified task completion are separate.
   * Dry-run and Hub registration leave taskCompleted false.
   */
  taskProgress?: {
    packagePublished: boolean;
    runtimeExecuted: boolean;
    taskCompleted: boolean;
    stage:
      | "capability_gap"
      | "package_published"
      | "runtime_executed"
      | "task_completed"
      | "dry_run"
      | "failed";
  };
  /** A2 — structured Hub gap when no executable Action (never invent ids). */
  capabilityNeed?: {
    goal: string;
    tasks: string[];
    needs: string[];
    preferredRoles: string[];
    suggestedResource: {
      intent: string;
      domain: string;
      role: string;
      requiredOutputs: string[];
      inputHints: string[];
    };
  };
  /** Verified Data Pool citations — never LLM-invented numerics. */
  dataPool?: {
    entityId: string | null;
    facts: Array<{
      factId: string;
      metricId: string;
      value: number;
      unit: string;
      period: string | null;
      version: string;
      sourceId: string;
    }>;
    derived: Array<{
      id: string;
      metricId: string;
      value: number;
      unit: string;
      formula: string;
      inputVersions: string[];
    }>;
    missing: string[];
  };
  /** Formula Pool v1.0 multi-resource compose (Data + Formula → artifact + evidence). */
  resourceCompose?: {
    composeId: string;
    formulaEvidenceIds: string[];
    artifactPath?: string;
  };
  /** Ontology-aware plan (traverse → discover → verify) — not LLM essay. */
  ontologyPlan?: {
    planId: string;
    ontologyId: string;
    ontologyVersion: string;
    traverse: { entityIds: string[]; relationIds: string[] };
    evidenceId: string;
    missing: string[];
    projection: {
      causes: string[];
      impactedEntities: string[];
      dueRisk: string | null;
      recommendedActions: string[];
    };
  };
  /** Resource Composition DAG (Discovery → Composition → Runtime). */
  composition?: {
    planId: string;
    discoverySource: string;
    stepCount: number;
    evidenceId: string;
    validationErrors: string[];
    /** Workflow checkpoint summary (Phase workflow engine). */
    workflow?: {
      workflowId: string;
      status: string;
      executionMode: string;
      nodes: Array<{ stepId: string; actionId: string; status: string; attempts: number }>;
    };
  };
  /** Published product/service — recommend/inquire only, never invoke. */
  unifiedDiscover?: {
    hits: Array<{
      resourceId: string;
      title: string;
      resourceType: string;
      consumeMode: string;
      version: string;
    }>;
    note: string;
    recommends?: Array<{ eventId: string; resourceId: string; resourceTitle: string }>;
    inquiries?: Array<{
      inquiryId: string;
      resourceId: string;
      status: string;
      resourceTitle: string;
    }>;
    engageNote?: string;
  };
  message: string;
};

export type FileChange = {
  path: string;
  before: string | null;
  after: string;
};

export type CodingAgentResult = {
  projectId: string;
  status: "ready" | "needs_fix";
  phases: Phase[];
  changes: FileChange[];
  guideline: { passed: boolean; issues: string[] };
  execution: ExecutionRecord | null;
  releaseId: string | null;
  message: string;
};

export type UsageRecord = {
  id: string;
  actionId: string;
  version: string;
  actorId: string;
  creatorId: string;
  verified: boolean;
  units: number;
  at: string;
};

export type StudioProject = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  publishedActionId: string | null;
  publishedVersion: string | null;
};

export type ReleasePackage = {
  id: string;
  projectId: string;
  actionId: string;
  version: string;
  createdAt: string;
  verified: boolean;
  files: string[];
  guideline: "pass" | "fail";
  executionId: string | null;
  readyToPublish: boolean;
};
