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
  type StudioJobKind,
} from "@/lib/action-platform/coding-agent/async-job/types";
import {
  makeIsCancelled,
  runCompositionKind,
  runKnowledgeLearningKind,
  type KindControl,
} from "@/lib/action-platform/coding-agent/async-job/kinds";
import { executeQueuedCodingAgentTask } from "@/lib/action-platform/coding-agent/orchestrator";
import { loadTask } from "@/lib/action-platform/coding-agent/task-store";
import { toStudioPollStatus } from "@/lib/action-platform/coding-agent/async-job/status";

let ticking = false;
const scheduled = new Set<string>();

/** Test hooks — real harness still runs; delays only affect lease/heartbeat timing. */
export const studioJobWorkerTestHooks: {
  beforeExecute?: (jobId: string) => Promise<void>;
  afterHeartbeat?: (jobId: string) => Promise<void>;
  /** Fires after each fenced phase write of a non-coding job (knowledge_learning / composition). */
  afterPhase?: (jobId: string, phase: string) => Promise<void>;
  leaseMs?: number;
  heartbeatMs?: number;
  suppressSchedule?: boolean;
} = {};

export function resetStudioJobWorkerTestHooks(): void {
  delete studioJobWorkerTestHooks.beforeExecute;
  delete studioJobWorkerTestHooks.afterHeartbeat;
  delete studioJobWorkerTestHooks.afterPhase;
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
  /** Claim only these workloads (default: any). */
  kinds?: readonly StudioJobKind[];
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
      kinds: input?.kinds,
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
      progress: {
        message:
          (job.kind ?? "coding_agent") === "coding_agent"
            ? "worker claimed — executing coding agent"
            : `worker claimed — ${job.kind}`,
      },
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

      if (job.kind && job.kind !== "coding_agent") {
        const ctl: KindControl = {
          isCancelled: makeIsCancelled(job.id, fenceToken, () => stopped),
          report: async (phase, message) => {
            if (stopped) return false;
            const wrote = await fencedProgressStudioJob({
              jobId: job.id,
              workerId,
              fenceToken,
              status: "running",
              progress: { stage: job.kind, phase, message },
            });
            if (!wrote.ok) stopped = true;
            if (wrote.ok && studioJobWorkerTestHooks.afterPhase) {
              await studioJobWorkerTestHooks.afterPhase(job.id, phase);
            }
            return wrote.ok;
          },
        };
        const outcome =
          job.kind === "knowledge_learning"
            ? await runKnowledgeLearningKind(job, ctl)
            : await runCompositionKind(job, ctl);
        if (stopped || outcome.status === "cancelled") {
          return { ran: true, jobId: job.id, status: "cancelled" };
        }
        const fin = await fencedFinalizeStudioJob({
          jobId: job.id,
          workerId,
          fenceToken,
          status: outcome.status,
          error: outcome.error ?? null,
          progress: { stage: job.kind, phase: outcome.phase, message: outcome.message },
        });
        return { ran: true, jobId: job.id, status: fin.ok ? outcome.status : fin.reason };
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
