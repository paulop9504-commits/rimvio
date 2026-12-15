/**
 * Workflow control used by the Desktop API.
 * Resume re-enters executeCompositionPlan. It does not start another Agent Runtime.
 */
import { executeCompositionPlan } from "@/lib/resource-composition/execute";
import { summarizeWorkflowNodes } from "@/lib/resource-composition/workflow-contract";
import {
  listWorkflowCheckpoints,
  loadWorkflowCheckpoint,
  loadWorkflowPlan,
  readWorkflowControl,
  writeWorkflowControl,
} from "@/lib/resource-composition/workflow-store";

const OPS = new Set(["status", "list", "pause", "resume", "cancel", "retry", "evidence"]);

export async function applyWorkflowControl(input: {
  op?: string;
  workflowId?: string;
  confirmSideEffectRetry?: boolean;
  externalStateVerified?: boolean;
}) {
  const op = String(input.op ?? "");
  if (!OPS.has(op)) return { ok: false as const, reason: "unknown_op" };
  if (op === "list") return { ok: true as const, workflows: await listWorkflowCheckpoints() };
  const workflowId = String(input.workflowId ?? "");
  const checkpoint = await loadWorkflowCheckpoint(workflowId);
  if (!checkpoint) return { ok: false as const, reason: "checkpoint_rejected" };

  if (op === "status" || op === "evidence") {
    const control = await readWorkflowControl(workflowId);
    const nodes = checkpoint.nodes.map((node) => ({
      stepId: node.stepId,
      actionId: node.actionId,
      status: node.status,
      attempts: node.attempts,
      evidenceId: node.evidenceId,
      failureReason: node.failureReason,
    }));
    return {
      ok: true as const,
      workflowId,
      goal: checkpoint.goal,
      status: checkpoint.status,
      executionMode: checkpoint.executionMode,
      updatedAt: checkpoint.updatedAt,
      control: control?.command ?? null,
      counts: summarizeWorkflowNodes(nodes),
      nodes,
      checkpointAloneDoesNotProveEffect: true as const,
    };
  }
  if (op === "pause") {
    const wrote = await writeWorkflowControl(workflowId, "pause");
    return { ...wrote, applied: "next_node_boundary", cancellationConfirmed: false };
  }
  if (op === "cancel") {
    const wrote = await writeWorkflowControl(workflowId, "cancel");
    return {
      ...wrote,
      cancellationRequested: true,
      cancellationConfirmed: false,
      note: "in-flight external work is not force-killed",
    };
  }
  const plan = await loadWorkflowPlan(workflowId);
  if (!plan) return { ok: false as const, reason: "plan_missing", checkpointValid: true };
  const ran = await executeCompositionPlan(plan, {
    actorId: "desktop-workflow-control",
    dryRun: checkpoint.executionMode === "dry-run",
    resumeCheckpoint: checkpoint,
    confirmSideEffectRetry: input.confirmSideEffectRetry === true,
    externalStateVerified: input.externalStateVerified === true,
  });
  return {
    ok: !ran.blocked,
    workflowId,
    status: ran.workflow?.status ?? checkpoint.status,
    blocked: ran.blocked,
    message: ran.message,
  };
}
