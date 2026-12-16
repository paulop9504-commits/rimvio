import { loadCompositionRun, saveCompositionRun } from "@/lib/action-platform/action-composition/store";
import type { CompositionRun } from "@/lib/action-platform/action-composition/types";
import { markStudioJobCancelled, requeueStudioJobForResume } from "@/lib/action-platform/coding-agent/async-job/cas-claim";
import { loadStudioJob, saveStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";

async function kick(projectId: string): Promise<void> {
  const { scheduleStudioJobWorker } = await import("@/lib/action-platform/coding-agent/async-job/worker");
  scheduleStudioJobWorker({ projectId });
}

/** Human approval for steps that need confirmation. Only a user action reaches this — never the worker. */
export async function approveCompositionRun(input: {
  runId: string;
  approvedBy: string;
  kickWorker?: boolean;
  /** nodeId -> price plan id the user was shown; approving a moved price is refused (Phase 14). */
  expectedPricePlans?: Record<string, string | null>;
}): Promise<CompositionRun | null> {
  const run = await loadCompositionRun(input.runId);
  if (!run) return null;
  if (run.status !== "awaiting_approval") return run;
  if (run.network?.awaiting.length) {
    if (run.userId && run.userId !== input.approvedBy) {
      throw new Error("only the user who owns this run can approve its paid Actions");
    }
    const [{ approveCompositionCosts }, { networkStore }] = await Promise.all([
      import("@/lib/action-platform/action-network/composition-gate"),
      import("@/lib/action-platform/action-network/store"),
    ]);
    try {
      await approveCompositionCosts(networkStore(), { userId: input.approvedBy, run, expectedPricePlans: input.expectedPricePlans });
    } catch (error) {
      // Keep the refreshed price on the run so the next approval click is for what the user now sees.
      await saveCompositionRun(run);
      throw error;
    }
  }
  run.approval = {
    required: true,
    reasons: run.approval?.reasons ?? [],
    approvedAt: new Date().toISOString(),
    approvedBy: input.approvedBy,
  };
  run.message = "approved — queued to execute";
  await saveCompositionRun(run);
  await requeueStudioJobForResume(run.id);
  if (input.kickWorker !== false) await kick(run.projectId);
  return run;
}

/**
 * Answer clarifying questions. The answers are appended to the goal and the run is re-planned —
 * nothing is invented on the user's behalf.
 */
export async function clarifyCompositionRun(input: {
  runId: string;
  answers: string;
  kickWorker?: boolean;
}): Promise<CompositionRun | null> {
  const run = await loadCompositionRun(input.runId);
  if (!run) return null;
  if (run.status !== "awaiting_clarification") return run;
  const answers = input.answers.trim().slice(0, 1_000);
  if (!answers) return run;
  run.goal = `${run.goal} ${answers}`.trim();
  run.plan = null;
  run.understanding = null;
  run.ranked = [];
  run.status = "queued";
  run.message = "clarified — queued to re-plan";
  await saveCompositionRun(run);
  const job = await loadStudioJob(run.id);
  if (job) {
    job.payload.userRequest = run.goal;
    if (job.payload.composition) job.payload.composition.goal = run.goal;
    await saveStudioJob(job);
  }
  await requeueStudioJobForResume(run.id);
  if (input.kickWorker !== false) await kick(run.projectId);
  return run;
}

export async function cancelCompositionRun(runId: string): Promise<CompositionRun | null> {
  const run = await loadCompositionRun(runId);
  if (!run) return null;
  if (run.status === "completed" || run.status === "failed" || run.status === "cancelled") return run;
  // Bumps the fence so an in-flight worker's next write is rejected; completed steps are never rolled back silently.
  await markStudioJobCancelled(runId);
  run.status = "cancelled";
  run.message = "cancelled";
  await saveCompositionRun(run);
  return run;
}
