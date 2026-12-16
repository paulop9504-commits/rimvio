/**
 * Studio job durability — file SSOT (Action Platform pattern) + optional Supabase dual-write.
 * Claim CAS semantics mirror PC Local Agent install-jobs claim.
 */
import path from "node:path";
import { ensureDir, platformRoot, readJson, writeJson, safeSegment } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import type { StudioJobRecord, StudioJobPollStatus } from "@/lib/action-platform/coding-agent/async-job/types";

const memory = new Map<string, StudioJobRecord>();

function jobsRoot(): string {
  return path.join(platformRoot(), "studio-jobs");
}

function jobPath(jobId: string): string {
  return path.join(jobsRoot(), `${safeSegment(jobId)}.json`);
}

export function clearStudioJobsForTests(): void {
  memory.clear();
}

export async function saveStudioJob(job: StudioJobRecord): Promise<void> {
  job.updatedAt = new Date().toISOString();
  memory.set(job.id, structuredClone(job));
  await ensureDir(jobsRoot());
  await writeJson(jobPath(job.id), job);
  await dualWriteSupabase(job).catch(() => undefined);
}

export async function loadStudioJob(jobId: string): Promise<StudioJobRecord | null> {
  const cached = memory.get(jobId);
  if (cached) return structuredClone(cached);
  const fromDisk = await readJson<StudioJobRecord>(jobPath(jobId));
  if (fromDisk) {
    memory.set(jobId, fromDisk);
    return structuredClone(fromDisk);
  }
  return null;
}

export async function listStudioJobs(): Promise<StudioJobRecord[]> {
  await ensureDir(jobsRoot());
  const { readdir } = await import("node:fs/promises");
  let names: string[] = [];
  try {
    names = await readdir(jobsRoot());
  } catch {
    return [...memory.values()].map((j) => structuredClone(j));
  }
  const out: StudioJobRecord[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const job = await loadStudioJob(name.replace(/\.json$/, ""));
    if (job) out.push(job);
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function dualWriteSupabase(job: StudioJobRecord): Promise<void> {
  const admin = createServiceRoleClient();
  if (!admin) return;
  // Table may not exist until migration 084 is applied — ignore errors.
  await admin.from("studio_agent_jobs" as never).upsert({
    id: job.id,
    project_id: job.projectId,
    user_id: job.userId,
    job_kind: job.kind ?? "coding_agent",
    status: job.status,
    task_id: job.taskId,
    worker_id: job.workerId,
    fence_token: job.fenceToken,
    lease_expires_at: job.leaseExpiresAt,
    attempt: job.attempt,
    max_attempts: job.maxAttempts,
    payload: job.payload,
    progress: job.progress,
    error: job.error,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    claimed_at: job.claimedAt,
    completed_at: job.completedAt,
  } as never);
}

/**
 * Compare-and-swap update — same idea as PC install-jobs:
 * `.update(...).eq("id").eq("status", expected)` only one winner.
 * File/memory path uses fence + expected status for the same effect.
 */
export async function casUpdateStudioJob(input: {
  jobId: string;
  expectedStatuses: readonly StudioJobPollStatus[];
  expectedFenceToken?: number;
  expectedWorkerId?: string | null;
  mutate: (job: StudioJobRecord) => StudioJobRecord | null;
}): Promise<{ ok: true; job: StudioJobRecord } | { ok: false; reason: "race_lost" | "not_found" }> {
  const current = await loadStudioJob(input.jobId);
  if (!current) return { ok: false, reason: "not_found" };
  if (!input.expectedStatuses.includes(current.status)) return { ok: false, reason: "race_lost" };
  if (input.expectedFenceToken !== undefined && current.fenceToken !== input.expectedFenceToken) {
    return { ok: false, reason: "race_lost" };
  }
  if (input.expectedWorkerId !== undefined && current.workerId !== input.expectedWorkerId) {
    return { ok: false, reason: "race_lost" };
  }
  const next = input.mutate(structuredClone(current));
  if (!next) return { ok: false, reason: "race_lost" };
  // Re-check after mutate preparation (single-threaded Node — still CAS vs concurrent ticks)
  const again = await loadStudioJob(input.jobId);
  if (
    !again ||
    !input.expectedStatuses.includes(again.status) ||
    (input.expectedFenceToken !== undefined && again.fenceToken !== input.expectedFenceToken) ||
    (input.expectedWorkerId !== undefined && again.workerId !== input.expectedWorkerId)
  ) {
    return { ok: false, reason: "race_lost" };
  }
  await saveStudioJob(next);
  return { ok: true, job: next };
}
