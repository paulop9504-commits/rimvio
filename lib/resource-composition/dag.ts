/** Composition engine — DAG validation only (P1). Does not invent numeric results. */

export type CompositionStep = {
  stepId: string;
  resourceId: string;
  dependsOn: string[];
  consumeMode: string;
};

export type CompositionPlan = {
  planId: string;
  utterance: string;
  steps: CompositionStep[];
};

export function validateCompositionDag(plan: CompositionPlan): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const ids = new Set(plan.steps.map((s) => s.stepId));
  for (const step of plan.steps) {
    for (const dep of step.dependsOn) {
      if (!ids.has(dep)) errors.push(`missing_dep:${step.stepId}->${dep}`);
    }
  }
  const visiting = new Set<string>();
  const seen = new Set<string>();
  const byId = new Map(plan.steps.map((s) => [s.stepId, s]));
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
  };
  for (const step of plan.steps) visit(step.stepId);
  return { ok: errors.length === 0, errors };
}
