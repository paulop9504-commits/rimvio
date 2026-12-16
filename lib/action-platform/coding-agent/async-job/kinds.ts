/**
 * Non-coding Studio workloads on the shared Phase B queue (claim → lease/heartbeat → fenced writes).
 * Same worker, same CAS claim — only the body differs by `job.kind`.
 */
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";

export type KindControl = {
  /** Fenced progress write — returns false once this worker lost ownership. */
  report: (phase: string, message: string) => Promise<boolean>;
  /** True when cancelled, or when another claim bumped the fence. */
  isCancelled: () => Promise<boolean>;
};

export type KindOutcome = {
  status: "completed" | "failed" | "awaiting_approval" | "cancelled";
  message: string;
  phase?: string;
  error?: string;
};

export function makeIsCancelled(jobId: string, fenceToken: number, stopped: () => boolean): () => Promise<boolean> {
  return async () => {
    if (stopped()) return true;
    const latest = await loadStudioJob(jobId);
    if (!latest) return true;
    return latest.status === "cancelled" || latest.fenceToken !== fenceToken;
  };
}

export async function runKnowledgeLearningKind(job: StudioJobRecord, ctl: KindControl): Promise<KindOutcome> {
  const { runKnowledgePipeline } = await import("@/lib/action-platform/knowledge-learning/pipeline");
  const config = job.payload.knowledge ?? {};
  const record = await runKnowledgePipeline({
    knowledgeId: job.taskId,
    catalog: (config.catalog ?? []) as Parameters<typeof runKnowledgePipeline>[0]["catalog"],
    allowRealRuntimeTest: config.allowRealRuntimeTest === true,
    isCancelled: ctl.isCancelled,
    onPhase: async (status, message) => {
      await ctl.report(status, message);
    },
  });
  if (record.jobStatus === "CANCELLED") return { status: "cancelled", message: record.message, phase: "CANCELLED" };
  if (record.jobStatus === "FAILED") {
    return { status: "failed", message: record.message, phase: "FAILED", error: record.message };
  }
  if (record.jobStatus === "WAITING_FOR_APPROVAL") {
    return { status: "awaiting_approval", message: record.message, phase: "WAITING_FOR_APPROVAL" };
  }
  return { status: "completed", message: record.message, phase: record.jobStatus };
}

export async function runCompositionKind(job: StudioJobRecord, ctl: KindControl): Promise<KindOutcome> {
  const [{ planComposition }, { buildCompositionCatalog }, { executeCompositionRun }, store, { executeAction }] =
    await Promise.all([
      import("@/lib/action-platform/action-composition/engine"),
      import("@/lib/action-platform/action-composition/catalog"),
      import("@/lib/action-platform/action-composition/execute"),
      import("@/lib/action-platform/action-composition/store"),
      import("@/lib/action-platform/runtime"),
    ]);

  const run = await store.loadCompositionRun(job.taskId);
  if (!run) return { status: "failed", message: "composition run missing", error: "composition run missing" };
  const config = job.payload.composition ?? { goal: run.goal };
  const gateUserId = run.userId ?? run.approval?.approvedBy ?? "anonymous";
  const catalog = await buildCompositionCatalog({ allowActionIds: config.allowActionIds, network: { userId: gateUserId } });

  if (!run.plan) {
    await ctl.report("planning", "understanding goal, discovering and ranking Actions");
    const planned = planComposition({ projectId: run.projectId, goal: run.goal, catalog: catalog.entries });
    Object.assign(run, planned, { id: run.id, createdAt: run.createdAt, approval: run.approval });
    await store.saveCompositionRun(run);
  }

  if (run.status === "awaiting_clarification") {
    return { status: "awaiting_approval", message: run.message, phase: "awaiting_clarification" };
  }
  if (run.status === "failed") return { status: "failed", message: run.message, phase: "failed", error: run.message };
  if (run.status === "awaiting_approval" && !run.approval?.approvedAt) {
    run.approval = run.approval ?? {
      required: true,
      reasons: run.plan?.validation.issues ?? [],
      approvedAt: null,
      approvedBy: null,
    };
    await store.saveCompositionRun(run);
    return { status: "awaiting_approval", message: run.message, phase: "awaiting_approval" };
  }
  if (config.execute === false) {
    return { status: "completed", message: run.message, phase: "plan_ready" };
  }

  await ctl.report("executing", `executing ${run.plan?.nodes.length ?? 0} planned steps`);
  const [{ createCompositionGate }, { networkStore }] = await Promise.all([
    import("@/lib/action-platform/action-network/composition-gate"),
    import("@/lib/action-platform/action-network/store"),
  ]);
  await executeCompositionRun(run, {
    gate: createCompositionGate({ store: networkStore(), userId: gateUserId }),
    getManifest: async (actionId) => catalog.manifests.get(actionId) ?? null,
    execute: executeAction,
    isCancelled: ctl.isCancelled,
    allowDestructive: Boolean(run.approval?.approvedAt),
    onProgress: async (current) => {
      await store.saveCompositionRun(current);
      await ctl.report("executing", current.message);
    },
  });
  await store.saveCompositionRun(run);

  if (run.status === "cancelled") return { status: "cancelled", message: run.message, phase: "cancelled" };
  if (run.status === "awaiting_approval") {
    return { status: "awaiting_approval", message: run.message, phase: "awaiting_approval" };
  }
  if (run.status === "completed") return { status: "completed", message: run.message, phase: "completed" };
  return { status: "failed", message: run.message, phase: "failed", error: run.message };
}
