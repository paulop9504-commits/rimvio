/**
 * Atomic claim + heartbeat + fenced writes for Studio jobs.
 *
 * Reused from PC Local Agent at code level:
 * - Claim CAS: `app/api/pc-agent/agent/install-jobs/claim/route.ts`
 *   (update only when status === queued; loser gets null)
 * - Task claim timestamp: `app/api/pc-agent/agent/tasks/claim/route.ts`
 *   (`claimed_by_agent_at` + status DISPATCHED)
 * - Heartbeat device touch: `app/api/pc-agent/agent/heartbeat/route.ts`
 * - Progress gated by ownership: `lib/pc-local-agent/task-dispatch.ts`
 *
 * Studio adds explicit lease expiry + fence_token so a revived old worker
 * cannot overwrite a new owner's work after reclaim.
 */
import { randomBytes } from "node:crypto";
import {
  casUpdateStudioJob,
  listStudioJobs,
  loadStudioJob,
  saveStudioJob,
} from "@/lib/action-platform/coding-agent/async-job/job-store";
import { isClaimablePollStatus, isTerminalPollStatus } from "@/lib/action-platform/coding-agent/async-job/status";
import {
  DEFAULT_STUDIO_LEASE_MS,
  type StudioClaimResult,
  type StudioFenceWriteResult,
  type StudioJobKind,
  type StudioJobRecord,
  type StudioJobPollStatus,
} from "@/lib/action-platform/coding-agent/async-job/types";

export function newStudioWorkerId(prefix = "studio-worker"): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export async function claimNextStudioJob(input: {
  workerId: string;
  projectId?: string;
  /** Restrict to these workloads; default = any kind (worker dispatches by `job.kind`). */
  kinds?: readonly StudioJobKind[];
  leaseMs?: number;
  nowMs?: number;
}): Promise<StudioClaimResult> {
  const nowMs = input.nowMs ?? Date.now();
  const leaseMs = input.leaseMs ?? DEFAULT_STUDIO_LEASE_MS;
  const jobs = await listStudioJobs();
  const candidate = jobs.find((job) => {
    if (input.projectId && job.projectId !== input.projectId) return false;
    if (input.kinds && !input.kinds.includes(job.kind ?? "coding_agent")) return false;
    if (isTerminalPollStatus(job.status)) return false;
    if (job.status === "awaiting_approval") return false;
    return isClaimablePollStatus(job.status, job.leaseExpiresAt, nowMs);
  });
  if (!candidate) return { ok: false, reason: "empty" };

  const expectedStatuses: StudioJobPollStatus[] =
    candidate.status === "queued"
      ? ["queued"]
      : candidate.status === "claimed" || candidate.status === "running"
        ? [candidate.status]
        : ["queued"];

  const claimed = await casUpdateStudioJob({
    jobId: candidate.id,
    expectedStatuses,
    expectedFenceToken: candidate.fenceToken,
    mutate: (job) => {
      if (!isClaimablePollStatus(job.status, job.leaseExpiresAt, nowMs)) return null;
      job.status = "claimed";
      job.workerId = input.workerId;
      job.fenceToken = job.fenceToken + 1;
      job.attempt += 1;
      job.claimedAt = new Date(nowMs).toISOString();
      job.leaseExpiresAt = new Date(nowMs + leaseMs).toISOString();
      job.error = null;
      return job;
    },
  });

  if (!claimed.ok) return { ok: false, reason: "race_lost" };
  return {
    ok: true,
    job: claimed.job,
    workerId: input.workerId,
    fenceToken: claimed.job.fenceToken,
  };
}

export async function heartbeatStudioJob(input: {
  jobId: string;
  workerId: string;
  fenceToken: number;
  leaseMs?: number;
  nowMs?: number;
}): Promise<StudioFenceWriteResult> {
  const nowMs = input.nowMs ?? Date.now();
  const leaseMs = input.leaseMs ?? DEFAULT_STUDIO_LEASE_MS;
  const updated = await casUpdateStudioJob({
    jobId: input.jobId,
    expectedStatuses: ["claimed", "running"],
    expectedFenceToken: input.fenceToken,
    expectedWorkerId: input.workerId,
    mutate: (job) => {
      if (job.status === "cancelled") return null;
      job.leaseExpiresAt = new Date(nowMs + leaseMs).toISOString();
      job.updatedAt = new Date(nowMs).toISOString();
      return job;
    },
  });
  if (!updated.ok) {
    const current = await loadStudioJob(input.jobId);
    if (current?.status === "cancelled") return { ok: false, reason: "cancelled" };
    return { ok: false, reason: "fence_rejected" };
  }
  return { ok: true, job: updated.job };
}

export async function fencedProgressStudioJob(input: {
  jobId: string;
  workerId: string;
  fenceToken: number;
  status?: StudioJobPollStatus;
  progress?: StudioJobRecord["progress"];
}): Promise<StudioFenceWriteResult> {
  const updated = await casUpdateStudioJob({
    jobId: input.jobId,
    expectedStatuses: ["claimed", "running", "awaiting_approval"],
    expectedFenceToken: input.fenceToken,
    expectedWorkerId: input.workerId,
    mutate: (job) => {
      if (job.status === "cancelled") return null;
      if (input.status) job.status = input.status;
      if (input.progress) job.progress = { ...job.progress, ...input.progress };
      return job;
    },
  });
  if (!updated.ok) {
    const current = await loadStudioJob(input.jobId);
    if (current?.status === "cancelled") return { ok: false, reason: "cancelled" };
    return { ok: false, reason: "fence_rejected" };
  }
  return { ok: true, job: updated.job };
}

export async function fencedFinalizeStudioJob(input: {
  jobId: string;
  workerId: string;
  fenceToken: number;
  status: "completed" | "failed" | "awaiting_approval" | "cancelled";
  error?: string | null;
  progress?: StudioJobRecord["progress"];
}): Promise<StudioFenceWriteResult> {
  const updated = await casUpdateStudioJob({
    jobId: input.jobId,
    expectedStatuses: ["claimed", "running", "awaiting_approval"],
    expectedFenceToken: input.fenceToken,
    expectedWorkerId: input.workerId,
    mutate: (job) => {
      job.status = input.status;
      job.error = input.error ?? null;
      if (input.progress) job.progress = { ...job.progress, ...input.progress };
      if (input.status === "awaiting_approval") {
        job.leaseExpiresAt = null;
        job.workerId = null;
        // Keep fence; resume will claim with new fence.
      } else {
        job.completedAt = new Date().toISOString();
        job.leaseExpiresAt = null;
      }
      return job;
    },
  });
  if (!updated.ok) return { ok: false, reason: "fence_rejected" };
  return { ok: true, job: updated.job };
}

export async function markStudioJobCancelled(jobId: string): Promise<StudioJobRecord | null> {
  const job = await loadStudioJob(jobId);
  if (!job) return null;
  job.status = "cancelled";
  job.completedAt = new Date().toISOString();
  job.leaseExpiresAt = null;
  job.fenceToken += 1; // invalidate any in-flight worker
  job.workerId = null;
  job.error = "cancelled by user";
  await saveStudioJob(job);
  return job;
}

export async function requeueStudioJobForResume(jobId: string): Promise<StudioJobRecord | null> {
  const job = await loadStudioJob(jobId);
  if (!job) return null;
  if (job.status !== "awaiting_approval" && job.status !== "cancelled") {
    if (isTerminalPollStatus(job.status)) return job;
  }
  job.status = "queued";
  job.workerId = null;
  job.leaseExpiresAt = null;
  job.completedAt = null;
  job.error = null;
  job.fenceToken += 1;
  await saveStudioJob(job);
  return job;
}
