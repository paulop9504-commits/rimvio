import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";
import type { CompositionRun } from "@/lib/action-platform/action-composition/types";

/**
 * Poll payload for the HTTP routes and Studio UI. `mock` is surfaced per step so fixture data is
 * never rendered as live success; step `output` is omitted (may carry user data) — evidence refs stay.
 */
export function summarizeComposition(run: CompositionRun, job: StudioJobRecord | null) {
  const steps = run.stepResults.map(({ output: _output, ...rest }) => rest);
  return {
    id: run.id,
    goal: run.goal,
    status: run.status,
    queueStatus: job?.status ?? null,
    phase: job?.progress.phase ?? null,
    message: run.message,
    understanding: run.understanding,
    ranked: run.ranked,
    plan: run.plan,
    steps,
    liveSteps: steps.filter((step) => step.ok && !step.mock).length,
    mockSteps: steps.filter((step) => step.ok && step.mock).length,
    approval: run.approval ?? null,
    network: run.network
      ? {
          costs: run.network.costs,
          awaiting: run.network.awaiting,
          approvedNodeIds: Object.keys(run.network.approvals),
        }
      : null,
    replanLog: run.replanLog,
    finalVerification: run.finalVerification,
    updatedAt: run.updatedAt,
  };
}

export type CompositionSummary = ReturnType<typeof summarizeComposition>;
