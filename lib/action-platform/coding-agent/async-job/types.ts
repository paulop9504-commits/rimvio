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

/** One claim/lease/fence queue for every Studio async workload — no per-feature queues. */
export const STUDIO_JOB_KINDS = ["coding_agent", "knowledge_learning", "composition"] as const;
export type StudioJobKind = (typeof STUDIO_JOB_KINDS)[number];

export type StudioJobRecord = {
  id: string;
  projectId: string;
  userId: string | null;
  /** Absent on pre-existing records → coding_agent. */
  kind?: StudioJobKind;
  status: StudioJobPollStatus;
  /**
   * Subject id (1:1): coding-agent task id, knowledge record id, or composition run id,
   * depending on `kind`.
   */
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
    /** knowledge_learning — serializable Hub catalog snapshot + real-runtime opt-in. */
    knowledge?: { catalog?: unknown[]; allowRealRuntimeTest?: boolean };
    /** composition — Studio never auto-approves; real desktop stays gated by env + flags. */
    composition?: {
      goal: string;
      execute?: boolean;
      approvedDestructive?: boolean;
      /** Restrict planning to these Hub Action ids. */
      allowActionIds?: string[];
    };
  };
  progress: {
    stage?: string;
    message?: string;
    iteration?: number;
    /** Fine-grained workload phase (e.g. knowledge EXTRACTING, composition executing). */
    phase?: string;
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
