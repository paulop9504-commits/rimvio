/**
 * P0-4 — Derive honest executionMode so dry-run/fixture never look like live completion.
 */
import { resolveHostPlatform } from "@/lib/action-platform/os-local";
import type { ProductAgentRun } from "@/lib/action-platform/types";

export type AgentExecutionMode = "fixture" | "dry_run" | "live" | "mixed" | "none" | "unsupported";

export type AgentExecutionHonesty = {
  executionMode: AgentExecutionMode;
  dataMode: ProductAgentRun["dataMode"];
  dryRun: boolean;
  osActionRuntime: string;
  executionStatus: ProductAgentRun["status"];
  verificationStatus: "passed" | "failed" | "skipped" | "partial";
  evidenceIds: string[];
  limitations: string[];
};

function outputDryRun(output: Record<string, unknown> | undefined): boolean {
  return output?.dryRun === true;
}

/** Opening Paint is not drawing. A live claim needs the pointer to have moved. */
function pointerDidNotDraw(output: Record<string, unknown> | undefined): boolean {
  if (!output || output.dryRun === true) return false;
  return output.paintOpened === true && output.uiInteracted === false;
}

export function deriveExecutionHonesty(
  run: Pick<
    ProductAgentRun,
    "status" | "dataMode" | "executions" | "evidenceIds" | "artifacts" | "phases" | "message"
  >,
  options?: { dryRunRequested?: boolean },
): AgentExecutionHonesty {
  const executions = run.executions ?? [];
  const anyDry = executions.some((e) => outputDryRun(e.output)) || options?.dryRunRequested === true;
  const modes = new Set(executions.map((e) => e.dataMode));
  const host = resolveHostPlatform();
  const osActionRuntime =
    host === "windows" ? "windows-local" : host === "macos" ? "macos-local" : "none";

  const limitations: string[] = [];
  let executionMode: AgentExecutionMode = "none";

  if (executions.length === 0) {
    executionMode = run.status === "failed" ? "none" : "none";
    if (run.phases?.some((p) => p.id === "discover" && p.status === "failed")) {
      limitations.push("No executable Hub Action bound — Runtime was not dispatched");
    }
  } else if (anyDry) {
    executionMode = modes.has("live") && modes.has("fixture") ? "mixed" : "dry_run";
    limitations.push("Dry-run only — real OS mutation was not performed");
  } else if (modes.size === 1 && modes.has("fixture")) {
    executionMode = "fixture";
    limitations.push("Fixture/sample data — not live market or external truth");
  } else if (modes.size === 1 && modes.has("live")) {
    executionMode = "live";
  } else if (modes.size > 1) {
    executionMode = "mixed";
    if (modes.has("fixture")) limitations.push("Includes fixture/sample Action outputs");
  }

  // Never label dry shutdown/paint as live completion
  if (anyDry && executionMode === "live") {
    executionMode = "dry_run";
  }

  const pointerSkipped = executions.some((e) => pointerDidNotDraw(e.output));
  if (pointerSkipped) {
    limitations.push("그림판을 열기만 하고 포인터는 그리지 않았습니다");
    if (executionMode === "live" || executionMode === "mixed") executionMode = "fixture";
  }

  let verificationStatus: AgentExecutionHonesty["verificationStatus"] = "skipped";
  if (executions.length === 0) {
    verificationStatus = run.status === "failed" ? "failed" : "skipped";
  } else if (executions.every((e) => e.verified)) {
    verificationStatus = "passed";
  } else if (executions.some((e) => e.verified)) {
    verificationStatus = "partial";
  } else {
    verificationStatus = "failed";
  }

  if (executionMode === "fixture") {
    limitations.push("Excel/report may be sample rows — do not treat as live analysis");
  }
  if (executionMode === "dry_run") {
    limitations.push("Do not tell the user the real desktop task completed");
  }

  return {
    executionMode,
    dataMode:
      (anyDry || executions.some((e) => pointerDidNotDraw(e.output))) && run.dataMode === "live"
        ? "fixture"
        : run.dataMode,
    dryRun: anyDry,
    osActionRuntime,
    executionStatus: run.status,
    verificationStatus,
    evidenceIds: run.evidenceIds ?? [],
    limitations: [...new Set(limitations)],
  };
}

/** Attach honesty fields onto a ProductAgentRun (mutates shallow copy). */
export function withExecutionHonesty<T extends ProductAgentRun>(
  run: T,
  options?: { dryRunRequested?: boolean },
): T & AgentExecutionHonesty {
  const honesty = deriveExecutionHonesty(run, options);
  return {
    ...run,
    ...honesty,
    // Keep top-level dataMode honest when dry-run leaked as live
    dataMode: honesty.dataMode,
    message: appendHonestyToMessage(run.message, honesty),
  };
}

function appendHonestyToMessage(message: string, honesty: AgentExecutionHonesty): string {
  if (honesty.limitations.some((item) => item.includes("포인터는 그리지"))) {
    if (message.includes("포인터는 그리지")) return message;
    return `${message} · 그림판을 열기만 하고 포인터는 그리지 않았습니다`;
  }
  if (honesty.executionMode === "dry_run") {
    if (/dry\s*run|실조작|실제\s*mspaint|실제\s*PC는/i.test(message)) return message;
    return `${message} · [executionMode=dry_run — 실제 OS 작업 없음]`;
  }
  if (honesty.executionMode === "fixture") {
    if (/샘플|fixture|실시간\s*시세가\s*아닙니다/i.test(message)) return message;
    return `${message} · [executionMode=fixture — 샘플 데이터]`;
  }
  return message;
}
