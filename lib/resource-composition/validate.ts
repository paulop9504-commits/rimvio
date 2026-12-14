import type { CompositionPlan, CompositionStep, CompositionValidation } from "@/lib/resource-composition/types";

function topoSort(steps: CompositionStep[]): { order: string[]; errors: string[] } {
  const errors: string[] = [];
  const ids = new Set(steps.map((s) => s.stepId));
  const byId = new Map(steps.map((s) => [s.stepId, s]));

  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (!ids.has(dep)) errors.push(`missing_dep:${step.stepId}->${dep}`);
    }
  }

  const visiting = new Set<string>();
  const seen = new Set<string>();
  const order: string[] = [];

  const visit = (id: string) => {
    if (seen.has(id)) return;
    if (visiting.has(id)) {
      errors.push(`cycle:${id}`);
      return;
    }
    visiting.add(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) visit(dep);
    visiting.delete(id);
    seen.add(id);
    order.push(id);
  };

  for (const step of steps) visit(step.stepId);
  return { order, errors };
}

function validateIo(steps: CompositionStep[]): string[] {
  const errors: string[] = [];
  const byId = new Map(steps.map((s) => [s.stepId, s]));

  for (const step of steps) {
    for (const map of step.inputMapping) {
      if (!map.fromStepId) continue;
      const producer = byId.get(map.fromStepId);
      if (!producer) {
        errors.push(`io_missing_producer:${step.stepId}:${map.fromStepId}`);
        continue;
      }
      if (!step.dependsOn.includes(map.fromStepId)) {
        errors.push(`io_without_dep:${step.stepId}:${map.fromStepId}`);
      }
      if (producer.outputKeys.length > 0 && !producer.outputKeys.includes(map.fromKey) && map.fromKey !== "*") {
        errors.push(`io_incompatible:${producer.stepId}.${map.fromKey}->${step.stepId}.${map.toKey}`);
      }
    }

    // invoke/query steps that declare required mapping but have empty deps and empty mapping
    if (
      (step.consumeMode === "invoke" || step.consumeMode === "query") &&
      step.dependsOn.length === 0 &&
      step.inputMapping.length === 0 &&
      step.resourceType === "action" &&
      /analy|report|write|xlsx|office/i.test(step.reason)
    ) {
      // Soft warning only — upstream fetch may be independent; hard-fail only when mapping refs break
    }
  }
  return errors;
}

function validatePermissions(steps: CompositionStep[]): string[] {
  const errors: string[] = [];
  for (const step of steps) {
    if (
      step.consumeMode === "invoke" &&
      step.resourceType === "action" &&
      (step.bindingStatus === "unbound" ||
        step.bindingStatus === "miss" ||
        !step.resourceId.trim())
    ) {
      errors.push(`unbound_resource:${step.stepId}`);
    }
    if (step.permission.destructive && step.permission.requiresConfirmation === false) {
      errors.push(`permission_destructive_unconfirmed:${step.stepId}`);
    }
    if (step.consumeMode === "invoke" && step.resourceType === "product") {
      errors.push(`product_not_invokable:${step.stepId}`);
    }
    if (step.consumeMode === "invoke" && step.resourceType === "service") {
      errors.push(`service_not_invokable:${step.stepId}`);
    }
    if (step.resourceType === "agent") {
      errors.push(`agent_not_executable_as_step:${step.stepId}`);
    }
  }
  return errors;
}

/** Full Composition DAG validation: cycle, missing deps, I/O, permission. */
export function validateCompositionPlan(plan: CompositionPlan): CompositionValidation {
  const { order, errors: topoErrors } = topoSort(plan.steps);
  const errors = [...topoErrors, ...validateIo(plan.steps), ...validatePermissions(plan.steps)];
  return { ok: errors.length === 0, errors, topologicalOrder: order };
}

/** @deprecated use validateCompositionPlan — kept for P0 test import */
export function validateCompositionDag(plan: {
  planId: string;
  utterance: string;
  steps: Array<{ stepId: string; resourceId: string; dependsOn: string[]; consumeMode: string }>;
}): { ok: boolean; errors: string[] } {
  const full: CompositionPlan = {
    planId: plan.planId,
    utterance: plan.utterance,
    discoverySource: "files",
    notes: [],
    schemaWarnings: [],
    steps: plan.steps.map((s) => ({
      stepId: s.stepId,
      resourceId: s.resourceId,
      resourceType: "data",
      title: s.resourceId,
      consumeMode: s.consumeMode,
      dependsOn: s.dependsOn,
      inputMapping: [],
      outputKeys: [],
      runtime: null,
      permission: { requiresConfirmation: false, destructive: false, risk: null },
      verification: [],
      recovery: { allowRetry: false, alternativeResourceIds: [] },
      parallelGroup: 0,
      reason: "legacy",
    })),
  };
  const result = validateCompositionPlan(full);
  return { ok: result.ok, errors: result.errors };
}
