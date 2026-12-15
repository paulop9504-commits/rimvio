/**
 * Phase 2.1 — Desktop / Agent execution result contract (honest real vs dry-run vs fixture).
 */
import { resolveHostPlatform } from "@/lib/action-platform/os-local";
import type { ProductAgentRun } from "@/lib/action-platform/types";
import {
  deriveExecutionHonesty,
  type AgentExecutionHonesty,
} from "@/lib/action-platform/execution-honesty";

/** Spec vocabulary: real | dry-run | fixture (+ internal mixed/none). */
export type DesktopExecutionMode = "real" | "dry-run" | "fixture" | "mixed" | "none" | "unsupported";

export type DesktopOperationStatus =
  | "completed"
  | "simulated"
  | "blocked"
  | "failed"
  | "partial";

export type DesktopExecutionContract = {
  executionId: string;
  executionMode: DesktopExecutionMode;
  operationStatus: DesktopOperationStatus;
  platform: "windows" | "macos" | "linux" | "unknown";
  runtime: string;
  actionId: string | null;
  actionIds: string[];
  output: Record<string, unknown> | null;
  evidence: string[];
  verificationStatus: AgentExecutionHonesty["verificationStatus"];
  dryRun: boolean;
  limitations: string[];
  message: string;
  /** True only when real mode + all steps verified + succeeded */
  completedForReal: boolean;
};

function toDesktopMode(
  mode: AgentExecutionHonesty["executionMode"],
): DesktopExecutionMode {
  if (mode === "live") return "real";
  if (mode === "dry_run") return "dry-run";
  if (mode === "fixture") return "fixture";
  if (mode === "mixed") return "mixed";
  if (mode === "unsupported") return "unsupported";
  return "none";
}

function toOperationStatus(
  run: ProductAgentRun,
  honesty: AgentExecutionHonesty,
  desktopMode: DesktopExecutionMode,
): DesktopOperationStatus {
  if (run.phases?.some((p) => p.id === "permission" && p.status === "failed")) {
    return "blocked";
  }
  if (honesty.verificationStatus === "failed" || run.status === "failed") {
    if (run.executions?.some((e) => e.verified)) return "partial";
    return "failed";
  }
  if (desktopMode === "dry-run" || desktopMode === "fixture") {
    return "simulated";
  }
  if (honesty.verificationStatus === "partial") return "partial";
  if (run.status === "succeeded" && honesty.verificationStatus === "passed" && desktopMode === "real") {
    return "completed";
  }
  if (run.status === "succeeded") {
    // Succeeded but not real+verified → never "completed"
    return desktopMode === "real" ? "partial" : "simulated";
  }
  return "failed";
}

export function buildDesktopExecutionContract(
  run: ProductAgentRun,
  options?: { dryRunRequested?: boolean },
): DesktopExecutionContract {
  const honesty = deriveExecutionHonesty(run, options);
  const desktopMode = toDesktopMode(honesty.executionMode);
  const operationStatus = toOperationStatus(run, honesty, desktopMode);
  const actionIds = (run.plan ?? []).map((p) => p.actionId);
  const primary = run.executions?.[0];
  const completedForReal =
    operationStatus === "completed" && desktopMode === "real" && honesty.verificationStatus === "passed";

  return {
    executionId: run.id,
    executionMode: desktopMode,
    operationStatus,
    platform: resolveHostPlatform(),
    runtime: honesty.osActionRuntime,
    actionId: actionIds[0] ?? primary?.actionId ?? null,
    actionIds,
    output: primary?.output ?? null,
    evidence: honesty.evidenceIds,
    verificationStatus: honesty.verificationStatus,
    dryRun: honesty.dryRun,
    limitations: honesty.limitations,
    message: run.message,
    completedForReal,
  };
}

/** Attach Phase 2.1 contract onto ProductAgentRun (alongside P0 honesty fields). */
export function withDesktopExecutionContract<T extends ProductAgentRun>(
  run: T,
  options?: { dryRunRequested?: boolean },
): T & { desktopContract: DesktopExecutionContract } {
  const desktopContract = buildDesktopExecutionContract(run, options);
  // Guard: never allow status succeeded to mean real completion when simulated
  let status = run.status;
  if (status === "succeeded" && desktopContract.operationStatus === "failed") {
    status = "failed";
  }
  return {
    ...run,
    status,
    desktopContract,
  };
}
