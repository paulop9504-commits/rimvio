/**
 * Studio async Job — PC Local Agent claim/heartbeat pattern for coding tasks.
 * @see app/api/pc-agent/agent/tasks/claim/route.ts
 * @see app/api/pc-agent/agent/install-jobs/claim/route.ts
 */

export const STUDIO_JOB_POLL_STATUSES = [
  "queued",
  "claimed",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
] as const;

export type StudioJobPollStatus = (typeof STUDIO_JOB_POLL_STATUSES)[number];

export type StudioJobRecord = {
  id: string;
  projectId: string;
  userId: string | null;
  status: StudioJobPollStatus;
  /** Matches coding-agent task id (1:1). */
  taskId: string;
  workerId: string | null;
  /** Monotonic fence — increments on every successful claim. Old workers must not write. */
  fenceToken: number;
  leaseExpiresAt: string | null;
  attempt: number;
  maxAttempts: number;
  payload: {
    userRequest: string;
    mode: string;
    maxIterations?: number;
    modelMode?: string;
    provider?: string | null;
    model?: string | null;
    forceDeterministic?: boolean;
  };
  progress: {
    stage?: string;
    message?: string;
    iteration?: number;
  };
  error: string | null;
  createdAt: string;
  updatedAt: string;
  claimedAt: string | null;
  completedAt: string | null;
};

export type StudioClaimResult =
  | { ok: true; job: StudioJobRecord; workerId: string; fenceToken: number }
  | { ok: false; reason: "empty" | "race_lost" | "store_error"; message?: string };

export type StudioFenceWriteResult =
  | { ok: true; job: StudioJobRecord }
  | { ok: false; reason: "fence_rejected" | "not_found" | "cancelled" | "store_error"; message?: string };

export const DEFAULT_STUDIO_LEASE_MS = 30_000;
export const DEFAULT_STUDIO_HEARTBEAT_MS = 8_000;
