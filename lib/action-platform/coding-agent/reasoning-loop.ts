/**
 * Phase 9 — Reasoning Loop decisions on the existing Studio Agent Harness.
 * User Goal → Analysis → Plan → Discovery → Selection → Permission → Execution → Observation → Next Decision.
 * Never skip observation. Structured state only — not a second Agent Runtime.
 */
import type {
  AgentTask,
  ReasoningDecision,
  ReasoningLoopState,
  ToolExecutionResult,
} from "@/lib/action-platform/coding-agent/types";
import { fingerprintError } from "@/lib/action-platform/coding-agent/context-builder";

export const REASONING_DECISIONS = [
  "CONTINUE",
  "RETRY",
  "RECOVER",
  "REQUEST_APPROVAL",
  "COMPLETE",
  "FAIL",
] as const satisfies readonly ReasoningDecision[];

export function emptyReasoningState(goal: string): ReasoningLoopState {
  return {
    goal: goal.trim().slice(0, 500),
    analyzedGoal: "",
    planSummary: "",
    selectedTools: [],
    lastDecision: "CONTINUE",
    lastDecisionReason: "start",
    observations: [],
    iteration: 0,
    startedAt: new Date().toISOString(),
    wallClockDeadlineMs: null,
  };
}

export function analyzeGoal(request: string): { analyzedGoal: string; planSummary: string } {
  const text = request.trim();
  const wantsVerify = /verify|검증|test|테스트|확인/i.test(text);
  const wantsWrite = /만들|작성|수정|고쳐|fix|write|create|patch/i.test(text);
  const wantsRead = /읽|찾아|inspect|search|보여/i.test(text);
  const analyzedGoal = text.slice(0, 280) || "(empty goal)";
  const steps = [
    "discover tools",
    wantsRead || !wantsWrite ? "inspect project" : null,
    wantsWrite ? "apply scoped edits" : null,
    wantsVerify || wantsWrite ? "observe + verify" : "observe results",
    "complete with evidence",
  ].filter(Boolean);
  return { analyzedGoal, planSummary: steps.join(" → ") };
}

export type NextDecisionInput = {
  task: AgentTask;
  lastResult: ToolExecutionResult | null;
  pendingApproval: boolean;
  cancelled: boolean;
  paused: boolean;
  wallClockExceeded: boolean;
  iterationCapExceeded: boolean;
  duplicateBlocked: boolean;
  sameErrorExceeded: boolean;
  modelSaidStop: boolean;
  verifiedComplete: boolean;
};

export function decideNextStep(input: NextDecisionInput): {
  decision: ReasoningDecision;
  reason: string;
} {
  if (input.cancelled) return { decision: "FAIL", reason: "cancelled by user" };
  if (input.paused) return { decision: "FAIL", reason: "paused" };
  if (input.pendingApproval) return { decision: "REQUEST_APPROVAL", reason: "sensitive operation needs approval" };
  if (input.wallClockExceeded) return { decision: "FAIL", reason: "wall-clock limit exceeded" };
  if (input.iterationCapExceeded) return { decision: "FAIL", reason: "max iterations exceeded" };
  if (input.duplicateBlocked) return { decision: "FAIL", reason: "duplicate tool call prevented" };
  if (input.sameErrorExceeded) return { decision: "FAIL", reason: "same error retry cap reached" };

  if (input.verifiedComplete) {
    return { decision: "COMPLETE", reason: "verification + evidence present" };
  }

  const last = input.lastResult;
  if (!last) {
    if (input.modelSaidStop) return { decision: "COMPLETE", reason: "model finished without tool calls" };
    return { decision: "CONTINUE", reason: "no tool result yet — continue planning" };
  }

  // Observation is mandatory before any success claim.
  if (!last.observed) {
    return { decision: "CONTINUE", reason: "observation pending" };
  }

  if (last.status === "rejected_unregistered" || last.status === "rejected_schema") {
    return { decision: "RETRY", reason: `invalid tool call: ${last.error ?? last.status}` };
  }
  if (last.status === "rejected_permission") {
    return { decision: "REQUEST_APPROVAL", reason: last.error ?? "permission required" };
  }
  if (last.status === "timeout") {
    return { decision: "RECOVER", reason: "tool timeout — recover or replan" };
  }
  if (last.status === "failed") {
    const fingerprint = fingerprintError(last.error ?? last.inputSummary);
    const streak = input.task.lastErrorFingerprint === fingerprint ? input.task.sameErrorStreak : 0;
    if (streak >= input.task.maxSameErrorRepairs) {
      return { decision: "FAIL", reason: "same failure repeated beyond repair budget" };
    }
    return { decision: "RECOVER", reason: last.error ?? "tool failed — analyze before retry" };
  }

  if (input.modelSaidStop) {
    // Exit code / ok alone is not complete when verification was required.
    if (input.task.acceptanceCriteria.some((c) => /verify|검증|evidence/i.test(c))) {
      const verified = Boolean(input.task.verificationResults?.verified);
      if (!verified) return { decision: "CONTINUE", reason: "model stopped but verification evidence missing" };
    }
    return { decision: "COMPLETE", reason: "observation accepted; model stop" };
  }

  return { decision: "CONTINUE", reason: "observation ok — select next tool" };
}

export function recordObservation(state: ReasoningLoopState, line: string): void {
  state.observations.push(line.slice(0, 400));
  if (state.observations.length > 64) state.observations.splice(0, state.observations.length - 64);
}
