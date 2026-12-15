import { shapeInputForAction } from "@/lib/action-platform/composer";
import { getExecutableAction } from "@/lib/action-platform/registry";
import { executeAction } from "@/lib/action-platform/runtime";
import { validateActionInput } from "@/lib/action-platform/validate";
import type { CompositionEvidenceRecord, CompositionPlan } from "@/lib/resource-composition/types";
import { validateCompositionPlan } from "@/lib/resource-composition/validate";
import { writeCompositionEvidence } from "@/lib/resource-composition/evidence";
import { findAlternativeResourceIds } from "@/lib/resource-composition/alternatives";
import {
  applyStepInputMappings,
  planToCheckpoint,
  resolveCheckpointExecutionMode,
  canTransitionWorkflow,
  decideAutoRetry,
  decideRecovery,
  explainWorkflowApproval,
  summarizeWorkflowPermissions,
  validateWorkflowDataflow,
  workflowApprovalFingerprint,
  workflowMetrics,
  type WorkflowApproval,
  type WorkflowCheckpoint,
  type WorkflowRunStatus,
} from "@/lib/resource-composition/workflow-contract";
import {
  readWorkflowControl,
  resolveDurableOutput,
  saveWorkflowCheckpoint,
  saveWorkflowPlan,
  storeDurableOutput,
  writeWorkflowControl,
} from "@/lib/resource-composition/workflow-store";

export type CompositionExecuteOptions = {
  actorId?: string;
  allowActionExecute?: boolean;
  confirmDestructive?: boolean;
  dryRun?: boolean;
  allowRealShutdown?: boolean;
  allowRealDesktop?: boolean;
  allowRealFiles?: boolean;
  allowRealInstall?: boolean;
  confirmSoftwareInstall?: boolean;
  /** Explicit user approval to repeat a non-idempotent node. Not implied by resume. */
  confirmSideEffectRetry?: boolean;
  /** Caller verified the external effect before a retry_after_verification node. */
  externalStateVerified?: boolean;
  /** Resume completed nodes from a prior checkpoint (do not re-run them). */
  resumeCheckpoint?: WorkflowCheckpoint | null;
  /** Bound to the plan fingerprint. A changed plan invalidates it. */
  workflowApproval?: WorkflowApproval | null;
  /** When true, a missing approval blocks before any handler. */
  requireWorkflowApproval?: boolean;
};

export type CompositionExecuteResult = {
  plan: CompositionPlan;
  validationOk: boolean;
  validationErrors: string[];
  evidence: CompositionEvidenceRecord;
  executions: Array<{
    id: string;
    actionId: string;
    status: "succeeded" | "partial" | "failed";
    verified: boolean;
    dataMode: "fixture" | "live";
    output: Record<string, unknown>;
    evidenceId: string | null;
    failureReason: string | null;
    checks: Array<{ rule: string; passed: boolean; detail: string }>;
    outcome: "succeeded" | "partial" | "failed";
  }>;
  artifacts: Array<{ executionId: string; fileName: string; href: string }>;
  blocked: boolean;
  message: string;
  workflow?: WorkflowCheckpoint;
};

/**
 * Validate → Permission → Runtime (action steps only) → Evidence.
 * product/service/knowledge/data steps are recorded, not falsely executed.
 */
export async function executeCompositionPlan(
  plan: CompositionPlan,
  options: CompositionExecuteOptions = {},
): Promise<CompositionExecuteResult> {
  const actorId = options.actorId ?? "guest";
  const validation = validateCompositionPlan(plan);
  const stepResults: CompositionEvidenceRecord["stepResults"] = [];
  const executions: CompositionExecuteResult["executions"] = [];
  const artifacts: CompositionExecuteResult["artifacts"] = [];
  if (!validation.ok) {
    const evidence = await writeCompositionEvidence({
      planId: plan.planId,
      utterance: plan.utterance,
      status: "blocked",
      validationErrors: validation.errors,
      stepResults: plan.steps.map((s) => ({
        stepId: s.stepId,
        resourceId: s.resourceId,
        status: "blocked",
        executionId: null,
        evidenceId: null,
        failureReason: validation.errors.join("; "),
        usedAlternative: null,
      })),
      notes: [...plan.notes, ...plan.schemaWarnings],
    });
    return {
      plan,
      validationOk: false,
      validationErrors: validation.errors,
      evidence,
      executions: [],
      artifacts: [],
      blocked: true,
      message: `Composition blocked: ${validation.errors.join("; ")}`,
    };
  }

  const dataflow = validateWorkflowDataflow(plan);
  if (!dataflow.ok) {
    const evidence = await writeCompositionEvidence({
      planId: plan.planId,
      utterance: plan.utterance,
      status: "blocked",
      validationErrors: dataflow.errors,
      stepResults: plan.steps.map((s) => ({
        stepId: s.stepId,
        resourceId: s.resourceId,
        status: "blocked",
        executionId: null,
        evidenceId: null,
        failureReason: dataflow.errors.join("; "),
        usedAlternative: null,
      })),
      notes: [...plan.notes, ...dataflow.warnings],
    });
    return {
      plan,
      validationOk: false,
      validationErrors: dataflow.errors,
      evidence,
      executions: [],
      artifacts: [],
      blocked: true,
      message: `Workflow dataflow blocked: ${dataflow.errors.join("; ")}`,
    };
  }

  const priorOutputs: Record<string, Record<string, unknown>> = {};
  const outputsByStepId: Record<string, Record<string, unknown>> = {};
  let blocked = false;
  let schemaFailed = false;
  let permissionFailed = false;
  let terminalStatus: WorkflowRunStatus | null = null;
  const retryNotes: string[] = [];

  const mode: WorkflowCheckpoint["executionMode"] =
    options.dryRun === true ? "dry-run" : "real";
  const workflow = options.resumeCheckpoint
    ? {
        ...options.resumeCheckpoint,
        status: "running" as const,
        resumedFrom: options.resumeCheckpoint.updatedAt,
        executionMode: mode,
      }
    : planToCheckpoint(plan, mode);
  const fingerprint = workflowApprovalFingerprint(plan);
  if (
    options.resumeCheckpoint?.approvalFingerprint &&
    options.resumeCheckpoint.approvalFingerprint !== fingerprint
  ) {
    const evidence = await writeCompositionEvidence({
      planId: plan.planId,
      utterance: plan.utterance,
      status: "blocked",
      validationErrors: ["plan_changed"],
      stepResults: [],
      notes: plan.notes,
    });
    return {
      plan,
      validationOk: false,
      validationErrors: ["plan_changed"],
      evidence,
      executions: [],
      artifacts: [],
      blocked: true,
      message: "plan_changed",
      workflow: options.resumeCheckpoint,
    };
  }
  const priorStatus = options.resumeCheckpoint?.status ?? workflow.status;
  if (options.resumeCheckpoint && !canTransitionWorkflow(priorStatus, "running")) {
    const evidence = await writeCompositionEvidence({
      planId: plan.planId,
      utterance: plan.utterance,
      status: "blocked",
      validationErrors: [`illegal_transition:${priorStatus}->running`],
      stepResults: [],
      notes: plan.notes,
    });
    return {
      plan,
      validationOk: false,
      validationErrors: [`illegal_transition:${priorStatus}->running`],
      evidence,
      executions: [],
      artifacts: [],
      blocked: true,
      message: `illegal_transition:${priorStatus}->running`,
      workflow: options.resumeCheckpoint,
    };
  }
  if (options.resumeCheckpoint) {
    await writeWorkflowControl(workflow.workflowId, null);
    workflow.transitions = [
      ...(workflow.transitions ?? []),
      {
        from: priorStatus,
        to: "running",
        at: new Date().toISOString(),
        reason: "resume_checkpoint",
      },
    ];
  }
  workflow.status = "running";
  workflow.approvalFingerprint = fingerprint;
  if (options.requireWorkflowApproval || options.workflowApproval) {
    const verdict = explainWorkflowApproval({
      plan,
      workflowId: workflow.workflowId,
      executionMode: options.dryRun === true ? "dry-run" : "real",
      approval: options.workflowApproval,
    });
    if (!verdict.ok) {
      const evidence = await writeCompositionEvidence({
        planId: plan.planId,
        utterance: plan.utterance,
        status: "blocked",
        validationErrors: [verdict.reason],
        stepResults: [],
        notes: [...plan.notes, "requiresPerActionGate"],
      });
      return {
        plan,
        validationOk: false,
        validationErrors: [verdict.reason],
        evidence,
        executions: [],
        artifacts: [],
        blocked: true,
        message: verdict.reason,
        workflow,
      };
    }
  }
  await saveWorkflowPlan(workflow.workflowId, plan);

  for (const node of workflow.nodes) {
    if (node.status === "completed" && node.outputRef) {
      const resolved = await resolveDurableOutput(workflow.workflowId, node.outputRef);
      if (!resolved.ok) {
        node.status = "failed";
        node.failureReason = resolved.reason;
        terminalStatus = "recovery_required";
        continue;
      }
      outputsByStepId[node.stepId] = resolved.value;
      priorOutputs[node.actionId] = resolved.value;
    }
  }

  if (options.allowActionExecute === false) {
    const evidence = await writeCompositionEvidence({
      planId: plan.planId,
      utterance: plan.utterance,
      status: "blocked",
      validationErrors: ["allowActionExecute=false"],
      stepResults: plan.steps.map((s) => ({
        stepId: s.stepId,
        resourceId: s.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: null,
        failureReason: "execute_disabled",
        usedAlternative: null,
      })),
      notes: plan.notes,
    });
    return {
      plan,
      validationOk: true,
      validationErrors: [],
      evidence,
      executions: [],
      artifacts: [],
      blocked: true,
      message: "Composition planned but Runtime execute disabled",
    };
  }

  for (const stepId of validation.topologicalOrder) {
    const step = plan.steps.find((s) => s.stepId === stepId)!;
    const node = workflow.nodes.find((n) => n.stepId === step.stepId);

    const control = await readWorkflowControl(workflow.workflowId);
    if (control?.command === "pause" && node?.status !== "completed" && !terminalStatus) {
      terminalStatus = "paused";
      blocked = true;
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: null,
        failureReason: "paused_before_schedule",
        usedAlternative: null,
      });
      break;
    }
    if (control?.command === "cancel" && node?.status !== "completed" && !terminalStatus) {
      terminalStatus = "cancelled";
      blocked = true;
      if (node && node.status !== "completed") {
        node.status = "cancelled";
        node.failureReason = "cancellation_requested";
      }
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: null,
        failureReason: "cancellation_requested_not_confirmed_for_in_flight_work",
        usedAlternative: null,
      });
      continue;
    }

    if (node?.status === "completed") {
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: node.evidenceId,
        failureReason: null,
        usedAlternative: null,
      });
      continue;
    }

    const depFailed = step.dependsOn.some((id) =>
      stepResults.some((r) => r.stepId === id && r.status === "failed"),
    );
    if (depFailed) {
      if (node) {
        node.status = "skipped";
        node.failureReason = "dependency_failed";
      }
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: null,
        failureReason: "dependency_failed",
        usedAlternative: null,
      });
      blocked = true;
      continue;
    }

    if (node?.status === "failed") {
      const policyAction = await getExecutableAction(step.resourceId);
      const decision = policyAction
        ? decideAutoRetry({
            step,
            failureReason: node.failureReason,
            policy: policyAction.executionPolicy ?? null,
            userApprovedRetry: options.confirmSideEffectRetry === true,
            externalStateVerified: options.externalStateVerified === true,
          })
        : { allow: false, reason: "unknown_semantics" };
      retryNotes.push(`retry_decision:${step.stepId}:${decision.reason}`);
      if (!decision.allow) {
        blocked = true;
        terminalStatus = "recovery_required";
        node.failureReason = `${node.failureReason ?? "failed"}; ${decision.reason}`;
        stepResults.push({
          stepId: step.stepId,
          resourceId: step.resourceId,
          status: "failed",
          executionId: null,
          evidenceId: node.evidenceId,
          failureReason: decision.reason,
          usedAlternative: null,
        });
        continue;
      }
    }

    if (step.consumeMode !== "invoke" || step.resourceType !== "action") {
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "skipped",
        executionId: null,
        evidenceId: null,
        failureReason: null,
        usedAlternative: null,
      });
      // Soft-pass reference outputs for downstream mapping
      priorOutputs[step.resourceId] = { title: step.title, resourceId: step.resourceId };
      continue;
    }

    if (step.permission.destructive && options.confirmDestructive !== true) {
      permissionFailed = true;
      blocked = true;
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "blocked",
        executionId: null,
        evidenceId: null,
        failureReason: "destructive_requires_confirmation",
        usedAlternative: null,
      });
      break;
    }

    let actionId = step.resourceId;
    let usedAlternative: string | null = null;
    let action = await getExecutableAction(actionId);

    if (!action) {
      const alts = step.recovery.alternativeResourceIds.length
        ? step.recovery.alternativeResourceIds
        : await findAlternativeResourceIds(actionId);
      for (const alt of alts) {
        const candidate = await getExecutableAction(alt);
        if (candidate) {
          action = candidate;
          usedAlternative = alt;
          actionId = alt;
          break;
        }
      }
    }

    if (!action) {
      blocked = true;
      stepResults.push({
        stepId: step.stepId,
        resourceId: step.resourceId,
        status: "failed",
        executionId: null,
        evidenceId: null,
        failureReason: "unpublished_or_missing_registry",
        usedAlternative: null,
      });
      continue;
    }

    const runOnce = async (
      target: NonNullable<typeof action>,
      targetId: string,
      altUsed: string | null,
    ) => {
      const shaped = shapeInputForAction(target, plan.utterance, priorOutputs);
      const mapped = applyStepInputMappings(step, outputsByStepId);
      for (const [key, value] of Object.entries(mapped)) {
        if (shaped.input[key] === undefined) shaped.input[key] = value;
      }
      if (step.permission.requiresConfirmation) {
        shaped.input.confirmation = options.confirmDestructive === true;
      }
      if (
        (target.id === "software.discover-install" || target.intent === "software_acquire") &&
        options.confirmSoftwareInstall === true
      ) {
        shaped.input.confirmInstall = true;
      }

      const schema = validateActionInput(target, shaped.input);
      if (!schema.ok) {
        return {
          kind: "schema" as const,
          errors: schema.errors,
          altUsed,
          targetId,
        };
      }

      const destructive = target.permissions.some((p) => p.destructive);
      const networkOk =
        target.runtimeRequirements.network &&
        !destructive &&
        target.permissions.every((p) => p.risk !== "critical");

      const execution = await executeAction(target, shaped.input, {
        actorId,
        recordUsage: true,
        approvedNetwork: networkOk ? true : undefined,
        approvedDestructive: destructive ? options.confirmDestructive === true : undefined,
        dryRun: options.dryRun,
        allowRealShutdown: options.allowRealShutdown,
        allowRealDesktop: options.allowRealDesktop,
        allowRealFiles: options.allowRealFiles ?? options.allowRealDesktop,
        allowRealInstall: options.allowRealInstall,
        idempotencyKey: `${plan.planId}:${targetId}:attempt:${(node?.attempts ?? 0) + 1}:${options.dryRun !== false}`,
      });

      return {
        kind: "ran" as const,
        execution,
        altUsed,
        targetId,
        target,
      };
    };

    let result = await runOnce(action, actionId, usedAlternative);
    const runFailed =
      result.kind === "ran" &&
      !(
        result.execution.verified &&
        (result.execution.artifactFileName || result.execution.output.accepted === true)
      );
    const recovery = decideRecovery({
      resourceId: step.resourceId,
      policy: action?.executionPolicy ?? null,
    });

    // A3: after verify fail, re-dispatch once via alternative_to (never invent ids).
    // Side-effecting failures do not get a substitute call. Compensation is not execution.
    if (runFailed && recovery.invokeAlternative && !usedAlternative) {
      const alts = step.recovery.alternativeResourceIds.length
        ? step.recovery.alternativeResourceIds
        : await findAlternativeResourceIds(step.resourceId);
      for (const alt of alts) {
        if (alt === actionId) continue;
        const candidate = await getExecutableAction(alt);
        if (!candidate) continue;
        result = await runOnce(candidate, alt, alt);
        usedAlternative = alt;
        actionId = alt;
        action = candidate;
        break;
      }
    }

    if (result.kind === "schema") {
      schemaFailed = true;
      blocked = true;
      stepResults.push({
        stepId: step.stepId,
        resourceId: result.targetId,
        status: "failed",
        executionId: null,
        evidenceId: null,
        failureReason: `schema: ${result.errors.join("; ")}`,
        usedAlternative: result.altUsed,
      });
      continue;
    }

    const { execution } = result;
    priorOutputs[action!.id] = execution.output;
    outputsByStepId[step.stepId] = execution.output;
    if (node) {
      node.attempts += 1;
      node.evidenceId = execution.evidenceId;
      node.outputRef = await storeDurableOutput(workflow.workflowId, step.stepId, execution.output);
      node.failureReason = execution.failureReason;
      if (
        !(execution.verified && (execution.artifactFileName || execution.output.accepted === true)) &&
        !recovery.invokeAlternative
      ) {
        node.failureReason = `${node.failureReason ?? "failed"}; ${recovery.reason}`;
        retryNotes.push(`recovery:${step.stepId}:${recovery.strategy}:${recovery.reason}`);
        terminalStatus = "recovery_required";
      }
      node.status =
        execution.verified && (execution.artifactFileName || execution.output.accepted === true)
          ? "completed"
          : "failed";
      workflow.status = node.status === "failed" ? "partially_completed" : "running";
      workflow.executionMode = resolveCheckpointExecutionMode(options.dryRun, [
        ...executions.map((row) => row.dataMode),
        execution.dataMode,
      ]);
      await saveWorkflowCheckpoint(workflow);
    }
    executions.push({
      id: execution.id,
      actionId: execution.actionId,
      status: execution.status,
      verified: execution.verified,
      dataMode: execution.dataMode,
      output: execution.output,
      evidenceId: execution.evidenceId,
      failureReason: execution.failureReason,
      checks: execution.checks,
      outcome: execution.outcome,
    });

    if (execution.checks.some((c) => c.rule === "permission" && !c.passed)) {
      permissionFailed = true;
    }

    const acceptedWithoutFile = execution.verified && execution.output.accepted === true;
    if (execution.verified && (execution.artifactFileName || acceptedWithoutFile)) {
      if (execution.artifactFileName) {
        artifacts.push({
          executionId: execution.id,
          fileName: execution.artifactFileName,
          href: `/api/platform/executions/${execution.id}/artifact`,
        });
      }
      stepResults.push({
        stepId: step.stepId,
        resourceId: actionId,
        status: "succeeded",
        executionId: execution.id,
        evidenceId: execution.evidenceId,
        failureReason: null,
        usedAlternative,
      });
    } else {
      blocked = true;
      stepResults.push({
        stepId: step.stepId,
        resourceId: actionId,
        status: "failed",
        executionId: execution.id,
        evidenceId: execution.evidenceId,
        failureReason: execution.failureReason ?? "unverified",
        usedAlternative,
      });
    }
  }

  const fromStatus = workflow.status;
  if (terminalStatus && canTransitionWorkflow(fromStatus, terminalStatus)) {
    workflow.status = terminalStatus;
  } else if (!terminalStatus && !blocked && workflow.nodes.every((n) => n.status === "completed" || n.status === "skipped")) {
    workflow.status = "completed";
  } else if (!terminalStatus && blocked && workflow.nodes.some((n) => n.status === "failed")) {
    workflow.status = workflow.nodes.some((n) => n.status === "completed")
      ? "recovery_required"
      : "failed";
  } else if (!terminalStatus) {
    workflow.status = blocked
      ? workflow.nodes.some((n) => n.status === "completed")
        ? "partially_completed"
        : "failed"
      : "completed";
  }
  if (fromStatus !== workflow.status) {
    workflow.transitions = [
      ...(workflow.transitions ?? []),
      {
        from: fromStatus,
        to: workflow.status,
        at: new Date().toISOString(),
        reason: terminalStatus ?? "node_results",
      },
    ];
  }
  workflow.executionMode = resolveCheckpointExecutionMode(
    options.dryRun,
    executions.map((row) => row.dataMode),
  );
  await saveWorkflowCheckpoint(workflow);

  const status =
    terminalStatus === "paused" || terminalStatus === "cancelled" || blocked ? "failed" : "succeeded";
  const evidence = await writeCompositionEvidence({
    planId: plan.planId,
    utterance: plan.utterance,
    status,
    validationErrors: [
      ...(schemaFailed ? ["schema_failed"] : []),
      ...(permissionFailed ? ["permission_failed"] : []),
    ],
    stepResults,
    notes: [
      ...plan.notes,
      ...plan.schemaWarnings,
      `workflow:${workflow.workflowId}:${workflow.status}:${workflow.executionMode}`,
      `permission_summary:${JSON.stringify(summarizeWorkflowPermissions(plan))}`,
      `approval_fingerprint:${workflow.approvalFingerprint ?? ""}`,
      ...retryNotes,
      `workflow_metrics:${JSON.stringify(workflowMetrics(workflow))}`,
    ],
  });

  return {
    plan,
    validationOk: true,
    validationErrors: [],
    evidence,
    executions,
    artifacts,
    blocked,
    workflow,
    message: blocked
      ? `Composition Runtime failed — ${executions.map((e) => e.failureReason).filter(Boolean).join("; ") || "not marked success"}`
      : `Composition Runtime ok · evidence=${evidence.id} · artifacts=${artifacts.length}`,
  };
}
