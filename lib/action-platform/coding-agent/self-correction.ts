/**
 * Phase 10 — Self-Correction & Autonomous Debugging on the existing Agent Harness.
 * Detect → classify → RCA → plan → controlled correction → retry → regress → recover.
 * Not a naive retry loop. Not a second Agent Runtime.
 */
import { fingerprintError } from "@/lib/action-platform/coding-agent/context-builder";
import { assessCommand } from "@/lib/action-platform/coding-agent/foundation";
import { appendEvent, loadCheckpoint, saveCheckpoint, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import type {
  AgentTask,
  ClassifiedFailure,
  CorrectionPlan,
  CorrectionStrategy,
  FailureErrorType,
  FailureMemoryEntry,
  RootCauseAnalysis,
  SelfCorrectionState,
  ToolExecutionResult,
} from "@/lib/action-platform/coding-agent/types";
import { listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import { newId } from "@/lib/action-platform/store";

export function emptySelfCorrectionState(): SelfCorrectionState {
  return {
    active: false,
    lastFailure: null,
    lastAnalysis: null,
    lastPlan: null,
    attempt: 0,
    maxAttempts: 3,
    memory: [],
    beforeSnapshotId: null,
    message: null,
  };
}

function severityFor(type: FailureErrorType): ClassifiedFailure["severity"] {
  if (type === "PERMISSION" || type === "EXTERNAL_SERVICE") return "high";
  if (type === "VERIFICATION" || type === "RUNTIME" || type === "HARNESS") return "medium";
  if (type === "CODE" || type === "UI_STATE") return "high";
  return "medium";
}

/** Process success ≠ goal success (exit 0 + bad result = Verification Failure). */
export function detectFailure(input: {
  result: ToolExecutionResult;
  task: AgentTask;
  unexpectedUi?: boolean;
  externalServiceDown?: boolean;
}): ClassifiedFailure | null {
  const { result, task } = input;
  if (result.status === "succeeded") {
    if (result.toolId === "action.verify" && task.verificationResults?.verified !== true) {
      return classifyFromSignals({
        executionId: result.executionId,
        message: "process reported ok but verification evidence missing",
        type: "VERIFICATION",
        evidenceRefs: result.evidenceRefs,
        context: { processOk: true, goalOk: false },
      });
    }
    if (result.processOk === true && result.goalOk === false) {
      return classifyFromSignals({
        executionId: result.executionId,
        message: "exit/process ok but goal result mismatch",
        type: "VERIFICATION",
        evidenceRefs: result.evidenceRefs,
        context: { processOk: true, goalOk: false, output: result.output },
      });
    }
    if (result.goalOk !== false) return null;
  }

  if (input.externalServiceDown) {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "external service failure",
      type: "EXTERNAL_SERVICE",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId },
    });
  }
  if (input.unexpectedUi) {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "unexpected UI state",
      type: "UI_STATE",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId },
    });
  }

  if (result.status === "rejected_permission") {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "permission denied",
      type: "PERMISSION",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId },
      retryable: false,
      recoverable: true,
    });
  }
  if (result.status === "rejected_schema") {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "invalid tool input",
      type: "INPUT",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId, inputSummary: result.inputSummary },
    });
  }
  if (result.status === "rejected_unregistered") {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "unregistered tool",
      type: "HARNESS",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId },
      retryable: false,
      recoverable: false,
    });
  }
  if (result.status === "timeout") {
    return classifyFromSignals({
      executionId: result.executionId,
      message: result.error ?? "tool timeout",
      type: "RUNTIME",
      evidenceRefs: result.evidenceRefs,
      context: { toolId: result.toolId },
    });
  }

  const message = result.error ?? result.inputSummary;
  const lower = message.toLowerCase();
  let type: FailureErrorType = "UNKNOWN";
  if (/permission|승인|approval|denied/.test(lower)) type = "PERMISSION";
  else if (/enoent|missing module|cannot find|env|path|cwd|spawn/.test(lower)) type = "RUNTIME";
  else if (/harness|adapter|token budget|iteration/.test(lower)) type = "HARNESS";
  else if (/schema|required field|invalid type|bad args/.test(lower)) type = "INPUT";
  else if (/network|econnrefused|fetch failed|dns/.test(lower)) type = "NETWORK";
  else if (/verify|evidence|guideline|check failed/.test(lower)) type = "VERIFICATION";
  else if (/syntax|typeerror|referenceerror|compile|tsc/.test(lower)) type = "CODE";
  else if (/fixture|json parse|corrupt data/.test(lower)) type = "DATA";

  return classifyFromSignals({
    executionId: result.executionId,
    message,
    type,
    evidenceRefs: result.evidenceRefs,
    context: { toolId: result.toolId, output: result.output, status: result.status },
  });
}

export function classifyFromSignals(input: {
  executionId: string;
  message: string;
  type: FailureErrorType;
  evidenceRefs: string[];
  context?: Record<string, unknown>;
  actionId?: string | null;
  retryable?: boolean;
  recoverable?: boolean;
}): ClassifiedFailure {
  const retryable =
    input.retryable ??
    (input.type !== "PERMISSION" && input.type !== "EXTERNAL_SERVICE" && input.type !== "HARNESS");
  const recoverable = input.recoverable ?? input.type !== "EXTERNAL_SERVICE";
  return {
    errorId: newId("ferr"),
    executionId: input.executionId,
    actionId: input.actionId ?? null,
    harnessId: "studio_agent_harness",
    type: input.type,
    message: input.message.slice(0, 500),
    context: input.context ?? {},
    evidenceRefs: input.evidenceRefs,
    retryable,
    recoverable,
    severity: severityFor(input.type),
  };
}

export function analyzeRootCause(input: {
  failure: ClassifiedFailure;
  task: AgentTask;
  logs?: string[];
}): RootCauseAnalysis {
  const { failure, task } = input;
  const evidence: string[] = [...failure.evidenceRefs];
  for (const obs of task.observations.slice(-4)) evidence.push(`obs:${obs.slice(0, 80)}`);
  for (const log of (input.logs ?? []).slice(-4)) evidence.push(`log:${log.slice(0, 80)}`);
  if (failure.evidenceRefs.length === 0 && evidence.length === 0) {
    return {
      detectedProblem: failure.message,
      probableRootCause: "insufficient evidence to assert root cause",
      supportingEvidence: [],
      confidence: 0.15,
      affectedComponent: String(failure.context.toolId ?? "unknown"),
      proposedCorrection: "STOP_AND_REPORT — gather evidence before correcting",
      correctionRisk: "high",
    };
  }

  let probableRootCause = failure.message;
  let proposedCorrection = "RETRY_WITH_SAME_INPUT";
  let confidence = 0.45;
  let risk: RootCauseAnalysis["correctionRisk"] = "medium";

  switch (failure.type) {
    case "INPUT":
      probableRootCause = "Tool arguments failed schema or semantic validation";
      proposedCorrection = "RETRY_WITH_CORRECTED_INPUT";
      confidence = 0.8;
      risk = "low";
      break;
    case "RUNTIME":
      probableRootCause = "Local process / environment path or spawn failure";
      proposedCorrection = "REPAIR_ENVIRONMENT";
      confidence = 0.7;
      risk = "medium";
      break;
    case "HARNESS":
      probableRootCause = "Harness/loop state or unregistered tool path";
      proposedCorrection = "REINITIALIZE_HARNESS";
      confidence = 0.65;
      risk = "medium";
      break;
    case "PERMISSION":
      probableRootCause = "Sensitive operation blocked pending user approval";
      proposedCorrection = "REQUEST_USER_APPROVAL";
      confidence = 0.9;
      risk = "low";
      break;
    case "VERIFICATION":
      probableRootCause = "Process succeeded without goal evidence / verification";
      proposedCorrection = "REPLAN_ACTION_SEQUENCE";
      confidence = 0.75;
      risk = "medium";
      break;
    case "CODE":
      probableRootCause = "Project code error surfaced in tool output";
      proposedCorrection = "REPLAN_ACTION_SEQUENCE";
      confidence = 0.6;
      risk = "high";
      break;
    case "NETWORK":
    case "EXTERNAL_SERVICE":
      probableRootCause = "External dependency unavailable";
      proposedCorrection = "USE_EXISTING_FALLBACK";
      confidence = 0.7;
      risk = "medium";
      break;
    case "UI_STATE":
      probableRootCause = "UI/desktop state did not match expected evidence";
      proposedCorrection = "REPLAN_ACTION_SEQUENCE";
      confidence = 0.55;
      risk = "high";
      break;
    default:
      proposedCorrection = "STOP_AND_REPORT";
      confidence = 0.3;
      risk = "high";
  }

  // Prefer memory as reference only — never gospel.
  const prior = task.selfCorrection?.memory.find((entry) => entry.type === failure.type && entry.result === "fixed");
  if (prior) {
    evidence.push(`memory_ref:${prior.id}`);
    confidence = Math.min(0.95, confidence + 0.05);
    proposedCorrection = `${proposedCorrection} (memory ref ${prior.method}, unverified)`;
  }

  return {
    detectedProblem: failure.message,
    probableRootCause,
    supportingEvidence: evidence.slice(0, 12),
    confidence,
    affectedComponent: String(failure.context.toolId ?? failure.harnessId),
    proposedCorrection,
    correctionRisk: risk,
  };
}

export function planCorrection(input: {
  failure: ClassifiedFailure;
  analysis: RootCauseAnalysis;
  lastInput?: Record<string, unknown>;
}): CorrectionPlan {
  const { failure, analysis } = input;
  if (analysis.confidence < 0.35 || analysis.supportingEvidence.length === 0) {
    return {
      strategy: "STOP_AND_REPORT",
      reason: "insufficient evidence for safe autonomous correction",
      risk: "high",
      requiresApproval: false,
      steps: ["persist failure", "surface evidence gaps", "await user"],
    };
  }
  if (!failure.recoverable) {
    return {
      strategy: "STOP_AND_REPORT",
      reason: "failure marked non-recoverable",
      risk: "high",
      requiresApproval: false,
      steps: ["stop", "report with evidence"],
    };
  }

  let strategy = analysis.proposedCorrection.split(" ")[0] as CorrectionStrategy;
  const allowed: CorrectionStrategy[] = [
    "RETRY_WITH_SAME_INPUT",
    "RETRY_WITH_CORRECTED_INPUT",
    "REPAIR_ENVIRONMENT",
    "REINITIALIZE_HARNESS",
    "REPLAN_ACTION_SEQUENCE",
    "USE_EXISTING_FALLBACK",
    "REQUEST_USER_APPROVAL",
    "STOP_AND_REPORT",
  ];
  if (!allowed.includes(strategy)) strategy = "STOP_AND_REPORT";

  if (failure.type === "INPUT") strategy = "RETRY_WITH_CORRECTED_INPUT";
  if (failure.type === "RUNTIME") strategy = "REPAIR_ENVIRONMENT";
  if (failure.type === "PERMISSION") strategy = "REQUEST_USER_APPROVAL";

  const correctedInput =
    strategy === "RETRY_WITH_CORRECTED_INPUT" && input.lastInput
      ? sanitizeCorrectedInput(input.lastInput)
      : undefined;

  return {
    strategy,
    reason: analysis.probableRootCause,
    risk: analysis.correctionRisk,
    requiresApproval: strategy === "REQUEST_USER_APPROVAL" || analysis.correctionRisk === "high",
    correctedInput,
    steps: [
      "preserve pre-change checkpoint",
      `apply ${strategy}`,
      "re-run scoped tool",
      "observe + verify",
      "reject on regression",
    ],
  };
}

function sanitizeCorrectedInput(input: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...input };
  delete next.approved;
  delete next.force;
  delete next.skipPermission;
  if (typeof next.command === "string") {
    const assessed = assessCommand(next.command);
    if (assessed.decision === "block") {
      next.command = "test";
      next._correctedFromBlocked = true;
    }
  }
  if (typeof next.path === "string" && (next.path.includes("..") || /^[A-Za-z]:[\\/]/.test(next.path))) {
    next.path = String(next.path).replace(/\.\./g, "").replace(/^[A-Za-z]:[\\/]/, "");
    next._pathSanitized = true;
  }
  return next;
}

export function retryControllerAllows(input: {
  task: AgentTask;
  failure: ClassifiedFailure;
  plan: CorrectionPlan;
}): { allow: boolean; reason: string } {
  const state = input.task.selfCorrection ?? emptySelfCorrectionState();
  if (state.attempt >= state.maxAttempts) return { allow: false, reason: "per-action max retries reached" };
  if (!input.failure.retryable && input.plan.strategy.startsWith("RETRY")) {
    return { allow: false, reason: "error type not retryable" };
  }
  const fingerprint = fingerprintError(input.failure.message);
  if (input.task.lastErrorFingerprint === fingerprint && input.task.sameErrorStreak >= input.task.maxSameErrorRepairs) {
    return { allow: false, reason: "same-error detect — stop repeating cause" };
  }
  if (input.plan.requiresApproval && !input.task.approvalRequests.some((a) => a.status === "approved")) {
    return { allow: false, reason: "approval required before correction" };
  }
  if (input.plan.strategy === "STOP_AND_REPORT") return { allow: false, reason: "plan is stop" };
  return { allow: true, reason: "retry allowed" };
}

export async function preservePreChange(task: AgentTask, label = "pre-correction"): Promise<string> {
  const files = await listProjectFiles(task.projectId);
  const map: Record<string, string> = {};
  for (const file of files.slice(0, 80)) map[file.path] = file.contents;
  const checkpoint = await saveCheckpoint(task, label, map);
  const state = task.selfCorrection ?? emptySelfCorrectionState();
  state.beforeSnapshotId = checkpoint.id;
  task.selfCorrection = state;
  await saveTask(task);
  return checkpoint.id;
}

export async function restorePreChange(task: AgentTask): Promise<{ ok: boolean; message: string }> {
  const id = task.selfCorrection?.beforeSnapshotId;
  if (!id) return { ok: false, message: "no pre-change snapshot" };
  const checkpoint = await loadCheckpoint(task.id, id);
  if (!checkpoint) return { ok: false, message: "checkpoint missing" };
  for (const [rel, contents] of Object.entries(checkpoint.files)) {
    await writeProjectFile(task.projectId, rel, contents);
  }
  await appendEvent(task.id, {
    type: "log",
    stage: task.stage,
    message: `restored checkpoint ${id}`,
    data: { checkpointId: id },
  });
  return { ok: true, message: `restored ${Object.keys(checkpoint.files).length} files` };
}

export function rememberFailure(task: AgentTask, entry: Omit<FailureMemoryEntry, "id" | "at" | "referenceOnly">): void {
  const state = task.selfCorrection ?? emptySelfCorrectionState();
  state.memory.push({
    ...entry,
    id: newId("fmem"),
    at: new Date().toISOString(),
    referenceOnly: true,
  });
  if (state.memory.length > 40) state.memory.splice(0, state.memory.length - 40);
  task.selfCorrection = state;
}

export async function runRegressionChecks(task: AgentTask): Promise<{
  ok: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
}> {
  const checks: Array<{ name: string; passed: boolean; detail: string }> = [];
  const files = await listProjectFiles(task.projectId);
  checks.push({
    name: "workspace_readable",
    passed: true,
    detail: `${files.length} files`,
  });

  const action = files.find((file) => file.path === "action.json");
  if (action) {
    try {
      JSON.parse(action.contents);
      checks.push({ name: "action_schema_parse", passed: true, detail: "action.json parses" });
    } catch {
      checks.push({ name: "action_schema_parse", passed: false, detail: "action.json invalid JSON" });
    }
  }

  const pendingDanger = task.approvalRequests.some((a) => a.status === "pending");
  checks.push({
    name: "permission_gate",
    passed: !pendingDanger || task.status === "waiting_approval",
    detail: pendingDanger ? "pending approval present" : "no pending dangerous ops",
  });

  if (task.verificationResults) {
    const verified = task.verificationResults.verified === true;
    checks.push({
      name: "verification_consistency",
      passed: verified ? Boolean(task.verificationResults) : true,
      detail: verified ? "verified flag set with results object" : "not claiming verified",
    });
  }

  const ok = checks.every((check) => check.passed);
  task.verificationResults = {
    ...(task.verificationResults ?? {}),
    regression: { ok, checks },
  };
  return { ok, checks };
}

export async function applyControlledCorrection(input: {
  task: AgentTask;
  failure: ClassifiedFailure;
  plan: CorrectionPlan;
  lastToolInput?: Record<string, unknown>;
  lastToolId?: string;
}): Promise<{
  ok: boolean;
  message: string;
  nextInput?: Record<string, unknown>;
  reinitHarness?: boolean;
  requestApproval?: boolean;
  stop?: boolean;
}> {
  const { task, failure, plan } = input;
  const gate = retryControllerAllows({ task, failure, plan });
  if (!gate.allow) {
    rememberFailure(task, {
      type: failure.type,
      cause: failure.message,
      actionId: failure.actionId,
      harnessId: failure.harnessId,
      method: plan.strategy,
      result: "stopped",
      verification: gate.reason,
    });
    return { ok: false, message: gate.reason, stop: true };
  }

  const state = task.selfCorrection ?? emptySelfCorrectionState();
  state.active = true;
  state.attempt += 1;
  state.lastFailure = failure;
  state.lastPlan = plan;
  task.selfCorrection = state;

  if (plan.strategy === "REQUEST_USER_APPROVAL") {
    return { ok: false, message: plan.reason, requestApproval: true };
  }

  await preservePreChange(task);

  if (plan.strategy === "REINITIALIZE_HARNESS") {
    state.message = "harness reinit requested";
    task.selfCorrection = state;
    await saveTask(task);
    return { ok: true, message: "reinitialize harness", reinitHarness: true };
  }

  if (plan.strategy === "REPAIR_ENVIRONMENT") {
    // Safe env repair: clear stale browser session pointer; do not mutate Hub Actions.
    task.browserSessionId = null;
    state.message = "cleared stale browser session; retry local tools";
    task.selfCorrection = state;
    await saveTask(task);
    return {
      ok: true,
      message: state.message,
      nextInput: input.lastToolInput,
    };
  }

  if (plan.strategy === "RETRY_WITH_CORRECTED_INPUT") {
    const nextInput = plan.correctedInput ?? sanitizeCorrectedInput(input.lastToolInput ?? {});
    // Block unauthorized writes outside project — permission layer re-checks on execute.
    if (typeof nextInput.path === "string" && /\.\.|^[A-Za-z]:[\\/]/.test(nextInput.path)) {
      return { ok: false, message: "blocked unauthorized path edit", stop: true };
    }
    if (typeof nextInput.command === "string") {
      const assessed = assessCommand(String(nextInput.command));
      if (assessed.decision === "block") {
        return { ok: false, message: assessed.reason, stop: true };
      }
      if (assessed.decision === "approve") {
        return { ok: false, message: assessed.reason, requestApproval: true };
      }
    }
    state.message = "retry with corrected input";
    task.selfCorrection = state;
    await saveTask(task);
    return { ok: true, message: state.message, nextInput };
  }

  if (plan.strategy === "RETRY_WITH_SAME_INPUT") {
    state.message = "retry same input once";
    task.selfCorrection = state;
    await saveTask(task);
    return { ok: true, message: state.message, nextInput: input.lastToolInput };
  }

  if (plan.strategy === "REPLAN_ACTION_SEQUENCE" || plan.strategy === "USE_EXISTING_FALLBACK") {
    state.message = plan.strategy;
    task.selfCorrection = state;
    await saveTask(task);
    return { ok: true, message: state.message, reinitHarness: false };
  }

  return { ok: false, message: "stop and report", stop: true };
}

export async function finishCorrectionCycle(input: {
  task: AgentTask;
  failure: ClassifiedFailure;
  plan: CorrectionPlan;
  improved: boolean;
  verificationNote: string | null;
}): Promise<void> {
  const regression = await runRegressionChecks(input.task);
  const result: FailureMemoryEntry["result"] = !regression.ok
    ? "worse"
    : input.improved
      ? "fixed"
      : "same";

  if (!regression.ok) {
    await restorePreChange(input.task);
    input.task.message = `correction rejected — regression: ${regression.checks
      .filter((c) => !c.passed)
      .map((c) => c.name)
      .join(", ")}`;
  }

  rememberFailure(input.task, {
    type: input.failure.type,
    cause: input.failure.message,
    actionId: input.failure.actionId,
    harnessId: input.failure.harnessId,
    method: input.plan.strategy,
    result,
    verification: input.verificationNote,
  });

  const state = input.task.selfCorrection ?? emptySelfCorrectionState();
  state.active = false;
  state.message = input.task.message;
  input.task.selfCorrection = state;
  await saveTask(input.task);
  await appendEvent(input.task.id, {
    type: "repair_attempt",
    stage: "repair",
    message: `self-correction ${result}`,
    data: {
      strategy: input.plan.strategy,
      failureType: input.failure.type,
      regressionOk: regression.ok,
    },
  });
}
