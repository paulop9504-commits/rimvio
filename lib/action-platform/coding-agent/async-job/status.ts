import type { AgentTaskStatus } from "@/lib/action-platform/coding-agent/types";
import type { StudioJobPollStatus } from "@/lib/action-platform/coding-agent/async-job/types";

/** Map durable AgentTask status → Studio poll vocabulary (compat). */
export function toStudioPollStatus(status: AgentTaskStatus | StudioJobPollStatus): StudioJobPollStatus {
  if (status === "waiting_approval" || status === "paused") return "awaiting_approval";
  if (status === "queued") return "queued";
  if (status === "claimed") return "claimed";
  if (status === "running") return "running";
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  if (status === "awaiting_approval") return "awaiting_approval";
  return "running";
}

export function isTerminalPollStatus(status: StudioJobPollStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

export function isClaimablePollStatus(status: StudioJobPollStatus, leaseExpiresAt: string | null, now = Date.now()): boolean {
  if (status === "queued") return true;
  if (status === "claimed" || status === "running") {
    if (!leaseExpiresAt) return true;
    return new Date(leaseExpiresAt).getTime() <= now;
  }
  // awaiting_approval is intentionally NOT claimable until resume requeues
  return false;
}
