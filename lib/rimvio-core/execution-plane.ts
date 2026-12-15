/**
 * Execution Plane — web request vs long Agent Job classification (infra Phase A).
 * Does not add a second Agent Runtime. Workers execute ADR-045 stages only.
 *
 * @see docs/INFRA_EXECUTION_PLANE.md
 * @see ADR-045 · ADR-062
 */

import type { RimvioTaskStatus } from "@/lib/rimvio-core/task-state";

/** Where work is allowed to run. */
export type ExecutionPlane = "web_request" | "agent_job_worker";

/**
 * Future Worker hosts. Only `local_process` is live today.
 * Swap via Adapter — do not fork Agent Runtime per host.
 */
export type ExecutionEnvironmentKind =
  | "local_process"
  | "vercel_sandbox"
  | "cloudflare"
  | "aws"
  | "desktop_local";

export type AgentJobKind =
  | "studio_coding_loop"
  | "studio_terminal"
  | "sandbox_browser"
  | "composition_workflow"
  | "spine_long_execute"
  | "interactive_short";

export type AgentJobControlOp = "pause" | "resume" | "cancel" | "retry" | "status";

/** Cooperative control already mirrored by Studio tasks + workflow-control. */
export const AGENT_JOB_CONTROL_OPS: readonly AgentJobControlOp[] = [
  "pause",
  "resume",
  "cancel",
  "retry",
  "status",
] as const;

export type ExecutionEnvironmentAdapter = {
  readonly kind: ExecutionEnvironmentKind;
  readonly supportsCancel: boolean;
  readonly supportsResume: boolean;
  readonly supportsNetworkPolicy: boolean;
  /** Provision / exec / destroy stay host-specific; Core only owns the contract. */
  describe(): string;
};

/** Measured gates before introducing Redis/BullMQ (or similar). All must be true. */
export type QueueTechIntroductionGates = {
  readonly timeoutHitRate7d: number;
  readonly concurrentJobsPeak: number;
  readonly queueWaitP95Sec: number;
  readonly resumeFailureAfterDeploy: boolean;
  readonly opsRunbookReady: boolean;
};

export const QUEUE_TECH_GATE_THRESHOLDS = {
  /** ≥5% of Agent Jobs hit request/platform timeout. */
  minTimeoutHitRate7d: 0.05,
  /** Sustained concurrent Jobs above single-instance comfort. */
  minConcurrentJobsPeak: 4,
  /** Queue wait p95 above this many seconds. */
  minQueueWaitP95Sec: 30,
} as const;

const SHORT: ReadonlySet<AgentJobKind> = new Set(["interactive_short"]);

const WORKER: ReadonlySet<AgentJobKind> = new Set([
  "studio_coding_loop",
  "studio_terminal",
  "sandbox_browser",
  "composition_workflow",
  "spine_long_execute",
]);

export function classifyExecutionPlane(kind: AgentJobKind): ExecutionPlane {
  if (SHORT.has(kind)) return "web_request";
  if (WORKER.has(kind)) return "agent_job_worker";
  return "web_request";
}

export function shouldEnqueueAsAsyncJob(kind: AgentJobKind): boolean {
  return classifyExecutionPlane(kind) === "agent_job_worker";
}

/** Map durable Task status vocabulary onto Job lifecycle (ADR-062). */
export function isTerminalJobStatus(status: RimvioTaskStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

export function createLocalProcessAdapter(): ExecutionEnvironmentAdapter {
  return {
    kind: "local_process",
    supportsCancel: true,
    supportsResume: true,
    supportsNetworkPolicy: false,
    describe: () => "Current Studio/foundation child_process jail (same host as Next).",
  };
}

export function listPlannedExecutionAdapters(): readonly ExecutionEnvironmentAdapter[] {
  return [
    createLocalProcessAdapter(),
    {
      kind: "vercel_sandbox",
      supportsCancel: true,
      supportsResume: true,
      supportsNetworkPolicy: true,
      describe: () => "Future Vercel Sandbox — not provisioned.",
    },
    {
      kind: "cloudflare",
      supportsCancel: true,
      supportsResume: true,
      supportsNetworkPolicy: true,
      describe: () => "Future Cloudflare Workers/Containers — not provisioned.",
    },
    {
      kind: "aws",
      supportsCancel: true,
      supportsResume: true,
      supportsNetworkPolicy: true,
      describe: () => "Future AWS Worker (ECS/Fargate/Batch) — not provisioned.",
    },
    {
      kind: "desktop_local",
      supportsCancel: true,
      supportsResume: true,
      supportsNetworkPolicy: false,
      describe: () => "Rimvio Desktop Local Agent / OS Action Runtime.",
    },
  ];
}

/**
 * Redis/BullMQ (or peer queue) may be introduced only when every gate trips.
 * Prefer Supabase job rows + Worker poll until then.
 */
export function evaluateQueueTechIntroduction(
  gates: QueueTechIntroductionGates,
): {
  readonly introduceQueueTech: boolean;
  readonly preferVercelNativeFirst: boolean;
  readonly reasons: readonly string[];
} {
  const reasons: string[] = [];
  if (gates.timeoutHitRate7d >= QUEUE_TECH_GATE_THRESHOLDS.minTimeoutHitRate7d) {
    reasons.push(
      `timeout_hit_rate ${(gates.timeoutHitRate7d * 100).toFixed(1)}% ≥ ${QUEUE_TECH_GATE_THRESHOLDS.minTimeoutHitRate7d * 100}%`,
    );
  }
  if (gates.concurrentJobsPeak >= QUEUE_TECH_GATE_THRESHOLDS.minConcurrentJobsPeak) {
    reasons.push(
      `concurrent_jobs_peak ${gates.concurrentJobsPeak} ≥ ${QUEUE_TECH_GATE_THRESHOLDS.minConcurrentJobsPeak}`,
    );
  }
  if (gates.queueWaitP95Sec >= QUEUE_TECH_GATE_THRESHOLDS.minQueueWaitP95Sec) {
    reasons.push(
      `queue_wait_p95 ${gates.queueWaitP95Sec}s ≥ ${QUEUE_TECH_GATE_THRESHOLDS.minQueueWaitP95Sec}s`,
    );
  }
  if (gates.resumeFailureAfterDeploy) {
    reasons.push("resume_failure_after_deploy");
  }
  const timeoutOk = gates.timeoutHitRate7d >= QUEUE_TECH_GATE_THRESHOLDS.minTimeoutHitRate7d;
  const pressureOk =
    gates.concurrentJobsPeak >= QUEUE_TECH_GATE_THRESHOLDS.minConcurrentJobsPeak ||
    gates.queueWaitP95Sec >= QUEUE_TECH_GATE_THRESHOLDS.minQueueWaitP95Sec ||
    gates.resumeFailureAfterDeploy;

  if (!gates.opsRunbookReady) {
    return {
      introduceQueueTech: false,
      preferVercelNativeFirst: true,
      reasons: [...reasons, "ops_runbook_not_ready"],
    };
  }

  const introduceQueueTech = timeoutOk && pressureOk;
  return {
    introduceQueueTech,
    preferVercelNativeFirst: true,
    reasons: introduceQueueTech
      ? reasons
      : reasons.length > 0
        ? [...reasons, "gates_incomplete"]
        : ["no_measured_bottleneck"],
  };
}

/** Metrics the infra plane must eventually emit (Phase B+). */
export type ExecutionPlaneMetricKind =
  | "job_duration_ms"
  | "queue_wait_ms"
  | "concurrent_jobs"
  | "cancel_rate"
  | "retry_count"
  | "estimated_cost_krw";

export const EXECUTION_PLANE_METRIC_KINDS: readonly ExecutionPlaneMetricKind[] = [
  "job_duration_ms",
  "queue_wait_ms",
  "concurrent_jobs",
  "cancel_rate",
  "retry_count",
  "estimated_cost_krw",
] as const;

/** Packages that must never appear until queue gates trip. */
export const FORBIDDEN_QUEUE_PACKAGES_UNTIL_GATED = [
  "redis",
  "ioredis",
  "bullmq",
  "bull",
  "@vercel/queue",
] as const;
