import { createCompositionRun } from "@/lib/action-platform/action-composition/engine";
import { saveCompositionRun } from "@/lib/action-platform/action-composition/store";
import type { CompositionRun } from "@/lib/action-platform/action-composition/types";
import { saveStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";

/** Enqueue only — planning and execution run in the claimed Phase B worker. */
export async function enqueueComposition(input: {
  projectId: string;
  goal: string;
  userId?: string | null;
  /** false = plan only (no Action execution). Default true. */
  execute?: boolean;
  allowActionIds?: string[];
  kickWorker?: boolean;
}): Promise<{ run: CompositionRun; job: StudioJobRecord }> {
  const run = createCompositionRun({ projectId: input.projectId, goal: input.goal.trim() });
  run.userId = input.userId ?? null;
  await saveCompositionRun(run);
  const now = new Date().toISOString();
  const job: StudioJobRecord = {
    id: run.id,
    projectId: run.projectId,
    userId: input.userId ?? null,
    kind: "composition",
    status: "queued",
    taskId: run.id,
    workerId: null,
    fenceToken: 0,
    leaseExpiresAt: null,
    attempt: 0,
    maxAttempts: 3,
    payload: {
      userRequest: run.goal,
      mode: "composition",
      composition: { goal: run.goal, execute: input.execute !== false, allowActionIds: input.allowActionIds },
    },
    progress: { stage: "composition", phase: "queued", message: "queued" },
    error: null,
    createdAt: now,
    updatedAt: now,
    claimedAt: null,
    completedAt: null,
  };
  await saveStudioJob(job);
  if (input.kickWorker !== false) {
    const { scheduleStudioJobWorker } = await import("@/lib/action-platform/coding-agent/async-job/worker");
    scheduleStudioJobWorker({ projectId: run.projectId });
  }
  return { run, job };
}
