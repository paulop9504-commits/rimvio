import { shapeInputForAction } from "@/lib/action-platform/composer";
import { getExecutableAction } from "@/lib/action-platform/registry";
import { executeAction } from "@/lib/action-platform/runtime";
import { validateActionInput } from "@/lib/action-platform/validate";
import type { CompositionEvidenceRecord, CompositionPlan } from "@/lib/resource-composition/types";
import { validateCompositionPlan } from "@/lib/resource-composition/validate";
import { writeCompositionEvidence } from "@/lib/resource-composition/evidence";
import { findAlternativeResourceIds } from "@/lib/resource-composition/alternatives";

export type CompositionExecuteOptions = {
  actorId?: string;
  allowActionExecute?: boolean;
  confirmDestructive?: boolean;
  dryRun?: boolean;
  allowRealShutdown?: boolean;
  allowRealDesktop?: boolean;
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
  const priorOutputs: Record<string, Record<string, unknown>> = {};
  let blocked = false;
  let schemaFailed = false;
  let permissionFailed = false;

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
      if (step.permission.requiresConfirmation) {
        shaped.input.confirmation = options.confirmDestructive === true;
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
        idempotencyKey: `${plan.planId}:${targetId}:${JSON.stringify(shaped.input)}:${options.dryRun !== false}`,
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

    // A3: after verify fail, re-dispatch once via alternative_to (never invent ids).
    if (
      result.kind === "ran" &&
      !(
        result.execution.verified &&
        (result.execution.artifactFileName || result.execution.output.accepted === true)
      ) &&
      !usedAlternative
    ) {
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

  const status = blocked ? "failed" : "succeeded";
  const evidence = await writeCompositionEvidence({
    planId: plan.planId,
    utterance: plan.utterance,
    status,
    validationErrors: [
      ...(schemaFailed ? ["schema_failed"] : []),
      ...(permissionFailed ? ["permission_failed"] : []),
    ],
    stepResults,
    notes: [...plan.notes, ...plan.schemaWarnings],
  });

  return {
    plan,
    validationOk: true,
    validationErrors: [],
    evidence,
    executions,
    artifacts,
    blocked,
    message: blocked
      ? `Composition Runtime failed — ${executions.map((e) => e.failureReason).filter(Boolean).join("; ") || "not marked success"}`
      : `Composition Runtime ok · evidence=${evidence.id} · artifacts=${artifacts.length}`,
  };
}
