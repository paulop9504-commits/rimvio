/**
 * Studio Job Worker — claims via CAS, heartbeats lease, runs existing coding harness.
 * Does not create a second Agent Runtime.
 */
import {
  claimNextStudioJob,
  fencedFinalizeStudioJob,
  fencedProgressStudioJob,
  heartbeatStudioJob,
  newStudioWorkerId,
} from "@/lib/action-platform/coding-agent/async-job/cas-claim";
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import {
  DEFAULT_STUDIO_HEARTBEAT_MS,
  DEFAULT_STUDIO_LEASE_MS,
} from "@/lib/action-platform/coding-agent/async-job/types";
import { executeQueuedCodingAgentTask } from "@/lib/action-platform/coding-agent/orchestrator";
import { loadTask } from "@/lib/action-platform/coding-agent/task-store";
import { toStudioPollStatus } from "@/lib/action-platform/coding-agent/async-job/status";

let ticking = false;
const scheduled = new Set<string>();

/** Test hooks — real harness still runs; delays only affect lease/heartbeat timing. */
export const studioJobWorkerTestHooks: {
  beforeExecute?: (jobId: string) => Promise<void>;
  afterHeartbeat?: (jobId: string) => Promise<void>;
  leaseMs?: number;
  heartbeatMs?: number;
  suppressSchedule?: boolean;
} = {};

export function resetStudioJobWorkerTestHooks(): void {
  delete studioJobWorkerTestHooks.beforeExecute;
  delete studioJobWorkerTestHooks.afterHeartbeat;
  delete studioJobWorkerTestHooks.leaseMs;
  delete studioJobWorkerTestHooks.heartbeatMs;
  studioJobWorkerTestHooks.suppressSchedule = false;
}

export function scheduleStudioJobWorker(input?: { projectId?: string }): void {
  if (studioJobWorkerTestHooks.suppressSchedule) return;
  const key = input?.projectId ?? "*";
  if (scheduled.has(key)) return;
  scheduled.add(key);
  const run = () => {
    scheduled.delete(key);
    void tickStudioJobWorker({ projectId: input?.projectId }).catch(() => undefined);
  };
  if (typeof setImmediate === "function") setImmediate(run);
  else setTimeout(run, 0);
}

export async function tickStudioJobWorker(input?: {
  projectId?: string;
  workerId?: string;
  leaseMs?: number;
}): Promise<{ ran: boolean; jobId?: string; status?: string; reason?: string }> {
  if (ticking) return { ran: false, reason: "busy" };
  ticking = true;
  const workerId = input?.workerId ?? newStudioWorkerId();
  const leaseMs = input?.leaseMs ?? studioJobWorkerTestHooks.leaseMs ?? DEFAULT_STUDIO_LEASE_MS;
  const heartbeatMs = studioJobWorkerTestHooks.heartbeatMs ?? DEFAULT_STUDIO_HEARTBEAT_MS;

  try {
    const claimed = await claimNextStudioJob({
      workerId,
      projectId: input?.projectId,
      leaseMs,
    });
    if (!claimed.ok) return { ran: false, reason: claimed.reason };

    const { job, fenceToken } = claimed;
    if (studioJobWorkerTestHooks.beforeExecute) {
      await studioJobWorkerTestHooks.beforeExecute(job.id);
    }

    const running = await fencedProgressStudioJob({
      jobId: job.id,
      workerId,
      fenceToken,
      status: "running",
      progress: { message: "worker claimed — executing coding agent" },
    });
    if (!running.ok) return { ran: false, jobId: job.id, reason: running.reason };

    let stopped = false;
    const heartbeat = setInterval(() => {
      void (async () => {
        const beat = await heartbeatStudioJob({ jobId: job.id, workerId, fenceToken, leaseMs });
        if (!beat.ok) {
          stopped = true;
          return;
        }
        if (studioJobWorkerTestHooks.afterHeartbeat) {
          await studioJobWorkerTestHooks.afterHeartbeat(job.id);
        }
      })();
    }, heartbeatMs);

    try {
      const freshJob = await loadStudioJob(job.id);
      if (!freshJob || freshJob.status === "cancelled") {
        return { ran: true, jobId: job.id, status: "cancelled" };
      }

      const task = await executeQueuedCodingAgentTask(job.taskId, {
        forceDeterministic: Boolean(job.payload.forceDeterministic),
        onProgress: async (snapshot) => {
          if (stopped) return;
          const poll = toStudioPollStatus(snapshot.status);
          if (poll === "awaiting_approval") {
            await fencedFinalizeStudioJob({
              jobId: job.id,
              workerId,
              fenceToken,
              status: "awaiting_approval",
              progress: {
                stage: snapshot.stage,
                message: snapshot.message,
                iteration: snapshot.iteration,
              },
            });
            stopped = true;
            return;
          }
          await fencedProgressStudioJob({
            jobId: job.id,
            workerId,
            fenceToken,
            status: "running",
            progress: {
              stage: snapshot.stage,
              message: snapshot.message,
              iteration: snapshot.iteration,
            },
          });
        },
      });

      const latest = await loadTask(job.taskId);
      const finalTask = latest ?? task;
      if (stopped || finalTask.status === "waiting_approval" || finalTask.status === "paused") {
        await fencedFinalizeStudioJob({
          jobId: job.id,
          workerId,
          fenceToken,
          status: "awaiting_approval",
          progress: {
            stage: finalTask.stage,
            message: finalTask.message,
            iteration: finalTask.iteration,
          },
        });
        return { ran: true, jobId: job.id, status: "awaiting_approval" };
      }
      if (finalTask.status === "cancelled") {
        await fencedFinalizeStudioJob({
          jobId: job.id,
          workerId,
          fenceToken,
          status: "cancelled",
          error: finalTask.message,
        });
        return { ran: true, jobId: job.id, status: "cancelled" };
      }
      if (finalTask.status === "failed") {
        const fin = await fencedFinalizeStudioJob({
          jobId: job.id,
          workerId,
          fenceToken,
          status: "failed",
          error: finalTask.message,
          progress: { stage: finalTask.stage, message: finalTask.message, iteration: finalTask.iteration },
        });
        return { ran: true, jobId: job.id, status: fin.ok ? "failed" : fin.reason };
      }

      const fin = await fencedFinalizeStudioJob({
        jobId: job.id,
        workerId,
        fenceToken,
        status: "completed",
        progress: { stage: finalTask.stage, message: finalTask.message, iteration: finalTask.iteration },
      });
      return { ran: true, jobId: job.id, status: fin.ok ? "completed" : fin.reason };
    } finally {
      clearInterval(heartbeat);
    }
  } finally {
    ticking = false;
    // Drain remaining queued work for this project.
    scheduleStudioJobWorker({ projectId: input?.projectId });
  }
}
