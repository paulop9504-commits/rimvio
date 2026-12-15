/**
 * Workflow contract projected from CompositionPlan — not a second Agent Runtime.
 */
import { createHash } from "node:crypto";
import type { ActionExecutionPolicy, ActionManifest } from "@/lib/action-platform/types";
import type { CompositionPlan, CompositionStep } from "@/lib/resource-composition/types";

export type WorkflowNodeStatus =
  | "pending"
  | "ready"
  | "running"
  | "completed"
  | "failed"
  | "retrying"
  | "blocked"
  | "skipped"
  | "cancelled"
  | "paused"
  | "recovery_required";

export type WorkflowRunStatus =
  | "created"
  | "validated"
  | "running"
  | "paused"
  | "completed"
  | "partially_completed"
  | "failed"
  | "cancelled"
  | "recovery_required";

export type WorkflowNodeState = {
  stepId: string;
  actionId: string;
  actionVersion: string | null;
  status: WorkflowNodeStatus;
  attempts: number;
  evidenceId: string | null;
  failureReason: string | null;
  /** Small output reference — not full file bodies. */
  outputRef: Record<string, unknown> | null;
};

export type WorkflowCheckpoint = {
  workflowId: string;
  planId: string;
  goal: string;
  version: "1";
  status: WorkflowRunStatus;
  executionMode: "real" | "dry-run" | "fixture" | "mixed" | "none";
  nodes: WorkflowNodeState[];
  updatedAt: string;
  resumedFrom: string | null;
  transitions?: Array<{ from: string; to: string; at: string; reason: string }>;
  /** Hash of the plan steps this checkpoint was allowed to run. */
  approvalFingerprint?: string;
};

const WORKFLOW_TRANSITIONS: Record<string, string[]> = {
  created: ["validated", "running", "failed", "cancelled"],
  validated: ["running", "failed", "cancelled"],
  running: ["paused", "completed", "partially_completed", "failed", "recovery_required", "cancelled"],
  paused: ["running", "cancelled", "recovery_required"],
  recovery_required: ["running", "completed", "failed", "cancelled", "paused"],
  partially_completed: ["running", "recovery_required", "failed", "cancelled", "completed"],
  cancelled: [],
  completed: [],
  failed: ["running", "recovery_required", "cancelled"],
};

export function canTransitionWorkflow(from: string, to: string): boolean {
  if (from === to) return true;
  return (WORKFLOW_TRANSITIONS[from] ?? []).includes(to);
}

const PRE_EFFECT = /schema|permission|input|dataflow|mapping/i;
const SIDE_EFFECT_ID = /pay|purchase|install|delete|email|publish|shutdown/i;

export function decideAutoRetry(input: {
  step: CompositionStep;
  failureReason: string | null;
  policy?: ActionExecutionPolicy | null;
  userApprovedRetry?: boolean;
  externalStateVerified?: boolean;
}): { allow: boolean; reason: string } {
  const failureReason = input.failureReason ?? "";
  if (PRE_EFFECT.test(failureReason)) return { allow: true, reason: "pre_effect" };

  const policy = input.policy ?? null;
  const approved = input.userApprovedRetry === true;
  if (policy) {
    if (policy.retryPolicy === "never") return { allow: false, reason: "retry_never" };
    if (policy.idempotency === "unknown" || policy.executionGuarantee === "unknown") {
      return approved
        ? { allow: true, reason: "user_approved" }
        : { allow: false, reason: "unknown_semantics" };
    }
    const needsGate =
      policy.idempotency !== "idempotent" ||
      policy.sideEffectLevel === "external" ||
      policy.retryPolicy !== "safe_retry" ||
      policy.executionGuarantee === "at_most_once" ||
      SIDE_EFFECT_ID.test(input.step.resourceId);
    if (needsGate) {
      if (policy.retryPolicy === "retry_after_verification" && input.externalStateVerified === true) {
        return { allow: true, reason: "external_verified" };
      }
      if (approved) return { allow: true, reason: "user_approved" };
      if (policy.retryPolicy === "retry_after_verification") {
        return { allow: false, reason: "verification_required" };
      }
      return { allow: false, reason: "approval_required" };
    }
    if (input.step.recovery.allowRetry === false) return { allow: false, reason: "blind_retry_blocked" };
    return { allow: true, reason: "idempotent" };
  }

  if (SIDE_EFFECT_ID.test(input.step.resourceId)) return { allow: false, reason: "blind_retry_blocked" };
  if (input.step.recovery.allowRetry === false) return { allow: false, reason: "blind_retry_blocked" };
  return { allow: true, reason: "undeclared_safe" };
}

export function decideRecovery(input: {
  resourceId: string;
  policy?: ActionExecutionPolicy | null;
}): {
  strategy: "alternative_action" | "manual_recovery";
  reason: string;
  invokeAlternative: boolean;
} {
  const policy = input.policy ?? null;
  const sideEffect =
    SIDE_EFFECT_ID.test(input.resourceId) ||
    policy?.idempotency === "non_idempotent" ||
    policy?.idempotency === "unknown" ||
    policy?.sideEffectLevel === "external" ||
    policy?.executionGuarantee === "at_most_once" ||
    policy?.executionGuarantee === "unknown" ||
    policy?.retryPolicy === "never" ||
    policy?.retryPolicy === "user_approval_required" ||
    policy?.retryPolicy === "recovery_only" ||
    policy?.retryPolicy === "retry_after_verification";
  if (sideEffect) {
    return { strategy: "manual_recovery", reason: "compensate_unsupported", invokeAlternative: false };
  }
  return { strategy: "alternative_action", reason: "alternative_allowed", invokeAlternative: true };
}

export function canAutoRetry(step: CompositionStep, failureReason: string | null): boolean {
  return decideAutoRetry({ step, failureReason }).allow;
}

/** Second attempt inside one executeAction call. Does not grant user approval. */
export function allowsInProcessRetry(manifest: ActionManifest): { allow: boolean; reason: string } {
  if (SIDE_EFFECT_ID.test(manifest.id)) return { allow: false, reason: "blind_retry_blocked" };
  const policy = manifest.executionPolicy;
  if (!policy) return { allow: true, reason: "undeclared_safe" };
  if (policy.retryPolicy === "never") return { allow: false, reason: "retry_never" };
  if (policy.idempotency === "unknown" || policy.executionGuarantee === "unknown") {
    return { allow: false, reason: "unknown_semantics" };
  }
  if (
    policy.idempotency !== "idempotent" ||
    policy.sideEffectLevel === "external" ||
    policy.retryPolicy !== "safe_retry" ||
    policy.executionGuarantee === "at_most_once"
  ) {
    if (policy.retryPolicy === "retry_after_verification") {
      return { allow: false, reason: "verification_required" };
    }
    return { allow: false, reason: "approval_required" };
  }
  return { allow: true, reason: "idempotent" };
}

export function summarizeWorkflowPermissions(plan: CompositionPlan): {
  scopes: string[];
  highestRisk: "low" | "medium" | "high" | "critical" | "none";
  destructive: boolean;
  requiresPerActionGate: true;
} {
  const rank = ["none", "low", "medium", "high", "critical"] as const;
  let highest: (typeof rank)[number] = "none";
  const scopes = new Set<string>();
  let destructive = false;
  for (const step of plan.steps) {
    if (step.permission.destructive) destructive = true;
    if (step.permission.risk && rank.indexOf(step.permission.risk) > rank.indexOf(highest)) {
      highest = step.permission.risk;
    }
    scopes.add(step.resourceId);
  }
  return { scopes: [...scopes], highestRisk: highest, destructive, requiresPerActionGate: true };
}

export type WorkflowApproval = {
  workflowId: string;
  planId: string;
  fingerprint: string;
  executionMode: "dry-run" | "real";
  approvedAt: string;
  expiresAt: string;
};

/** Stable hash of the steps an approval is allowed to run. */
export function workflowApprovalFingerprint(plan: CompositionPlan): string {
  const body = JSON.stringify({
    planId: plan.planId,
    steps: plan.steps.map((step) => ({
      stepId: step.stepId,
      resourceId: step.resourceId,
      resourceVersion: step.resourceVersion ?? null,
      dependsOn: step.dependsOn,
      inputMapping: step.inputMapping,
      permission: step.permission,
      allowRetry: step.recovery.allowRetry,
    })),
  });
  return createHash("sha256").update(body).digest("hex");
}

export function issueWorkflowApproval(input: {
  plan: CompositionPlan;
  workflowId: string;
  executionMode: WorkflowApproval["executionMode"];
  ttlMs?: number;
  now?: Date;
}): WorkflowApproval {
  const now = input.now ?? new Date();
  const ttl = input.ttlMs ?? 15 * 60 * 1000;
  return {
    workflowId: input.workflowId,
    planId: input.plan.planId,
    fingerprint: workflowApprovalFingerprint(input.plan),
    executionMode: input.executionMode,
    approvedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
  };
}

export function explainWorkflowApproval(input: {
  plan: CompositionPlan;
  workflowId: string;
  executionMode: WorkflowApproval["executionMode"];
  approval: WorkflowApproval | null | undefined;
  now?: Date;
}): { ok: true } | { ok: false; reason: string } {
  const approval = input.approval;
  if (!approval) return { ok: false, reason: "approval_missing" };
  if (approval.workflowId !== input.workflowId) return { ok: false, reason: "approval_workflow_mismatch" };
  if (approval.planId !== input.plan.planId) return { ok: false, reason: "approval_plan_mismatch" };
  if (approval.executionMode !== input.executionMode) return { ok: false, reason: "approval_mode_mismatch" };
  if (Date.parse(approval.expiresAt) <= (input.now ?? new Date()).getTime()) {
    return { ok: false, reason: "approval_expired" };
  }
  if (approval.fingerprint !== workflowApprovalFingerprint(input.plan)) {
    return { ok: false, reason: "approval_mismatch" };
  }
  return { ok: true };
}

export type ProposedWorkflowNode = {
  id: string;
  actionId: string;
  actionVersion?: string;
  dependsOn?: string[];
  fromKey?: string;
  toKey?: string;
  fromStepId?: string;
};

/** Reject a proposed graph before any Action handler runs. */
export function validateProposedWorkflow(
  nodes: ProposedWorkflowNode[],
  knownActionIds: ReadonlySet<string>,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const node of nodes) {
    if (!node.id || ids.has(node.id)) errors.push(`duplicate_or_empty:${node.id || "?"}`);
    ids.add(node.id);
    if (!knownActionIds.has(node.actionId)) errors.push(`unknown_action:${node.actionId}`);
    if (node.dependsOn?.includes(node.id)) errors.push(`self_dependency:${node.id}`);
  }
  for (const node of nodes) {
    for (const dep of node.dependsOn ?? []) {
      if (!ids.has(dep)) errors.push(`missing_dependency:${node.id}->${dep}`);
    }
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  function walk(id: string) {
    if (done.has(id)) return;
    if (visiting.has(id)) {
      errors.push(`cycle:${id}`);
      return;
    }
    visiting.add(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) walk(dep);
    visiting.delete(id);
    done.add(id);
  }
  for (const node of nodes) walk(node.id);
  return { ok: errors.length === 0, errors };
}

const PROPOSED_NODE_LIMIT = 8;

function schemaKeys(manifest: ActionManifest, side: "input" | "output"): string[] {
  const schema = side === "input" ? manifest.inputSchema : manifest.outputSchema;
  return Object.keys(schema?.properties ?? {});
}

function allowRetryForManifest(manifest: ActionManifest): boolean {
  if (SIDE_EFFECT_ID.test(manifest.id)) return false;
  const policy = manifest.executionPolicy;
  if (!policy) return true;
  return (
    policy.idempotency === "idempotent" &&
    policy.retryPolicy === "safe_retry" &&
    policy.sideEffectLevel !== "external" &&
    policy.executionGuarantee !== "unknown" &&
    policy.executionGuarantee !== "at_most_once"
  );
}

/**
 * Turn a proposed graph into a CompositionPlan.
 * Permissions, versions, and retry policy come from the registry manifest.
 * Fields on the proposal other than id, action, version, dependency, and mapping are ignored.
 */
export function planFromProposedWorkflow(input: {
  planId: string;
  utterance: string;
  nodes: ProposedWorkflowNode[];
  manifests: ReadonlyMap<string, ActionManifest>;
}): { ok: true; plan: CompositionPlan } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!/^plan_[A-Za-z0-9][A-Za-z0-9._-]{0,64}$/.test(input.planId)) errors.push("invalid_plan_id");
  if (input.nodes.length === 0) errors.push("empty_workflow");
  if (input.nodes.length > PROPOSED_NODE_LIMIT) errors.push("resource_limit");
  const known = new Set(input.manifests.keys());
  const shape = validateProposedWorkflow(input.nodes, known);
  errors.push(...shape.errors);
  if (errors.length > 0) return { ok: false, errors };

  const manifests = input.manifests;
  const steps: CompositionStep[] = [];
  for (const node of input.nodes) {
    const manifest = manifests.get(node.actionId);
    if (!manifest) {
      errors.push(`unknown_action:${node.actionId}`);
      continue;
    }
    if (node.actionVersion && node.actionVersion !== manifest.version) {
      errors.push(`version_mismatch:${node.id}:${node.actionVersion}!=${manifest.version}`);
    }
    const rank = ["low", "medium", "high", "critical"] as const;
    let risk: (typeof rank)[number] | null = null;
    let destructive = false;
    let requiresConfirmation = false;
    for (const permission of manifest.permissions) {
      if (permission.destructive) destructive = true;
      if (permission.requiresConfirmation) requiresConfirmation = true;
      if (risk == null || rank.indexOf(permission.risk) > rank.indexOf(risk)) risk = permission.risk;
    }
    const mapping =
      node.fromKey || node.toKey || node.fromStepId
        ? [{ fromStepId: node.fromStepId ?? "", fromKey: node.fromKey ?? "", toKey: node.toKey ?? "" }]
        : [];
    if (mapping.length > 0) {
      const map = mapping[0]!;
      if (!map.fromStepId || !map.fromKey || !map.toKey) errors.push(`invalid_mapping:${node.id}`);
      if (map.fromStepId && !(node.dependsOn ?? []).includes(map.fromStepId)) {
        errors.push(`missing_dependency:${node.id}->${map.fromStepId}`);
      }
      const source = input.nodes.find((row) => row.id === map.fromStepId);
      const sourceManifest = source ? manifests.get(source.actionId) : undefined;
      if (sourceManifest && map.fromKey && !schemaKeys(sourceManifest, "output").includes(map.fromKey)) {
        errors.push(`schema_mismatch:${map.fromStepId}.${map.fromKey}->${node.id}.${map.toKey}`);
      }
      if (map.toKey && !schemaKeys(manifest, "input").includes(map.toKey)) {
        errors.push(`schema_mismatch:${map.fromStepId}.${map.fromKey}->${node.id}.${map.toKey}`);
      }
      const fromType = sourceManifest?.outputSchema.properties[map.fromKey]?.type;
      const toType = manifest.inputSchema.properties[map.toKey]?.type;
      if (fromType && toType && fromType !== toType) {
        errors.push(`schema_mismatch:${map.fromStepId}.${map.fromKey}->${node.id}.${map.toKey}`);
      }
    }
    steps.push({
      stepId: node.id,
      resourceId: manifest.id,
      resourceVersion: manifest.version,
      resourceType: "action",
      title: manifest.name,
      consumeMode: "invoke",
      dependsOn: node.dependsOn ?? [],
      inputMapping: mapping.filter((row) => row.fromStepId && row.fromKey && row.toKey),
      outputKeys: schemaKeys(manifest, "output"),
      outputContract: schemaKeys(manifest, "output"),
      inputContract: manifest.inputSchema.required ?? [],
      runtime: manifest.runtimeRequirements.adapter,
      permission: { requiresConfirmation, destructive, risk },
      verification: manifest.verification.rules,
      recovery: { allowRetry: allowRetryForManifest(manifest), alternativeResourceIds: [] },
      bindingStatus: "bound",
      parallelGroup: 0,
      reason: "proposed_workflow",
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    plan: {
      planId: input.planId,
      utterance: input.utterance.slice(0, 240),
      discoverySource: "action_registry",
      notes: ["proposed_workflow", "permissions_from_registry"],
      schemaWarnings: [],
      steps,
    },
  };
}

export function planToCheckpoint(
  plan: CompositionPlan,
  mode: WorkflowCheckpoint["executionMode"] = "none",
): WorkflowCheckpoint {
  return {
    workflowId: `wf_${plan.planId}`,
    planId: plan.planId,
    goal: plan.utterance.slice(0, 240),
    version: "1",
    status: "created",
    executionMode: mode,
    nodes: plan.steps
      .filter((s) => s.resourceType === "action")
      .map((s) => ({
        stepId: s.stepId,
        actionId: s.resourceId,
        actionVersion: s.resourceVersion ?? null,
        status: "pending" as const,
        attempts: 0,
        evidenceId: null,
        failureReason: null,
        outputRef: null,
      })),
    updatedAt: new Date().toISOString(),
    resumedFrom: null,
    transitions: [],
    approvalFingerprint: workflowApprovalFingerprint(plan),
  };
}

/** Explicit mapping schema check — runs before Runtime. */
export function validateWorkflowDataflow(plan: CompositionPlan): {
  ok: boolean;
  errors: string[];
  warnings: string[];
} {
  const byId = new Map(plan.steps.map((s) => [s.stepId, s]));
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const step of plan.steps) {
    for (const dep of step.dependsOn) {
      if (!byId.has(dep)) errors.push(`missing_dependency:${step.stepId}->${dep}`);
    }
    for (const map of step.inputMapping) {
      if (!map.fromStepId) continue;
      const src = byId.get(map.fromStepId);
      if (!src) {
        errors.push(`mapping_source_missing:${map.fromStepId}`);
        continue;
      }
      if (map.fromKey === "*") continue;
      const produced = new Set([...(src.outputKeys ?? []), ...(src.outputContract ?? [])]);
      if (produced.size > 0 && !produced.has(map.fromKey)) {
        errors.push(
          `schema_mismatch:${src.stepId}.${map.fromKey}->${step.stepId}.${map.toKey}`,
        );
      }
    }
    const required = step.inputContract ?? [];
    if (required.length > 0 && step.inputMapping.length === 0 && step.dependsOn.length > 0) {
      warnings.push(`input_unmapped:${step.stepId}`);
    }
  }

  // Cycle already handled by composition validator; flag self-deps
  for (const step of plan.steps) {
    if (step.dependsOn.includes(step.stepId)) errors.push(`self_dependency:${step.stepId}`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function applyStepInputMappings(
  step: CompositionStep,
  outputsByStepId: Record<string, Record<string, unknown>>,
): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const map of step.inputMapping) {
    if (!map.fromStepId) continue;
    const src = outputsByStepId[map.fromStepId];
    if (!src) continue;
    if (map.fromKey === "*") {
      for (const [k, v] of Object.entries(src)) {
        if (input[k] === undefined) input[k] = v;
      }
    } else if (map.fromKey in src && src[map.fromKey] !== "[redacted]") {
      input[map.toKey] = src[map.fromKey];
    }
  }
  return input;
}

export function shrinkOutputRef(output: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(output)) {
    if (typeof value === "string") {
      out[key] = value.length > 240 ? `${value.slice(0, 80)}…` : value;
    } else if (typeof value === "number" || typeof value === "boolean" || value == null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = { kind: "array", length: value.length };
    } else if (typeof value === "object") {
      out[key] = { kind: "object", keys: Object.keys(value as object).slice(0, 16) };
    }
  }
  return out;
}

/** Checkpoint mode follows action dataMode. Dry-run stays dry-run. Fixture is never labeled real. */
export function resolveCheckpointExecutionMode(
  dryRun: boolean | undefined,
  dataModes: Array<string | null | undefined>,
): WorkflowCheckpoint["executionMode"] {
  if (dryRun === true) return "dry-run";
  const normalized = new Set(
    dataModes
      .filter((mode): mode is string => typeof mode === "string" && mode.length > 0)
      .map((mode) => {
        if (mode === "live") return "real";
        if (mode === "dry_run" || mode === "simulated") return "dry-run";
        return mode;
      }),
  );
  if (normalized.size === 0) return "none";
  if (normalized.size > 1) return "mixed";
  const only = [...normalized][0];
  if (only === "fixture" || only === "dry-run" || only === "real" || only === "mixed" || only === "none") {
    return only;
  }
  return "mixed";
}

export function summarizeWorkflowNodes(
  nodes: Array<{ status: string }>,
): {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  skipped: number;
  cancelled: number;
} {
  const count = (status: string) => nodes.filter((node) => node.status === status).length;
  return {
    total: nodes.length,
    completed: count("completed"),
    failed: count("failed"),
    pending: count("pending") + count("ready"),
    skipped: count("skipped"),
    cancelled: count("cancelled"),
  };
}

export function workflowMetrics(cp: WorkflowCheckpoint): {
  nodeCount: number;
  completed: number;
  failed: number;
  skipped: number;
  cancelled: number;
  paused: number;
  recoveryRequired: number;
  retryCount: number;
  resumeCount: number;
  successRate: number;
} {
  const nodeCount = cp.nodes.length;
  const completed = cp.nodes.filter((n) => n.status === "completed").length;
  const failed = cp.nodes.filter((n) => n.status === "failed").length;
  const skipped = cp.nodes.filter((n) => n.status === "skipped").length;
  const cancelled = cp.nodes.filter((n) => n.status === "cancelled").length;
  const paused = cp.nodes.filter((n) => n.status === "paused").length;
  const recoveryRequired = cp.nodes.filter((n) => n.status === "recovery_required").length;
  const retryCount = cp.nodes.reduce((sum, node) => sum + Math.max(0, node.attempts - 1), 0);
  const resumeCount = (cp.transitions ?? []).filter((row) => row.to === "running" && row.from !== "created").length;
  return {
    nodeCount,
    completed,
    failed,
    skipped,
    cancelled,
    paused,
    recoveryRequired,
    retryCount,
    resumeCount,
    successRate: nodeCount === 0 ? 0 : completed / nodeCount,
  };
}
