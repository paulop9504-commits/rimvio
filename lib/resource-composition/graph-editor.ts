import { newId } from "@/lib/action-platform/store";
import type { CompositionPlan, CompositionStep, IoMapping } from "@/lib/resource-composition/types";
import { validateCompositionPlan } from "@/lib/resource-composition/validate";

const NODE_W = 140;
const NODE_H = 52;

export function layoutCompositionSteps(steps: CompositionStep[]): CompositionStep[] {
  const groups = [...new Set(steps.map((s) => s.parallelGroup))].sort((a, b) => a - b);
  const byGroup = new Map<number, CompositionStep[]>();
  for (const step of steps) {
    const list = byGroup.get(step.parallelGroup) ?? [];
    list.push(step);
    byGroup.set(step.parallelGroup, list);
  }
  return steps.map((step) => {
    if (step.position) return step;
    const groupIndex = groups.indexOf(step.parallelGroup);
    const peers = byGroup.get(step.parallelGroup) ?? [];
    const peerIndex = peers.findIndex((row) => row.stepId === step.stepId);
    return {
      ...step,
      position: {
        x: 40 + Math.max(0, groupIndex) * 180,
        y: 40 + Math.max(0, peerIndex) * 70,
      },
    };
  });
}

export function ensurePlanLayout(plan: CompositionPlan): CompositionPlan {
  return { ...plan, steps: layoutCompositionSteps(plan.steps) };
}

export function recomputeParallelGroups(steps: CompositionStep[]): CompositionStep[] {
  const byId = new Map(steps.map((s) => [s.stepId, s]));
  const depth = new Map<string, number>();
  const visit = (id: string, stack: Set<string>): number => {
    if (depth.has(id)) return depth.get(id)!;
    if (stack.has(id)) return 0;
    stack.add(id);
    const step = byId.get(id);
    const d = step?.dependsOn.length
      ? 1 + Math.max(...step.dependsOn.map((dep) => visit(dep, stack)))
      : 0;
    stack.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const step of steps) visit(step.stepId, new Set());
  return steps.map((step) => ({ ...step, parallelGroup: depth.get(step.stepId) ?? 0 }));
}

export function moveCompositionStep(
  plan: CompositionPlan,
  stepId: string,
  position: { x: number; y: number },
): CompositionPlan {
  return {
    ...plan,
    steps: plan.steps.map((step) =>
      step.stepId === stepId
        ? { ...step, position: { x: Math.round(position.x), y: Math.round(position.y) } }
        : step,
    ),
  };
}

export function addCompositionStep(
  plan: CompositionPlan,
  input: {
    resourceId: string;
    resourceType: string;
    title: string;
    consumeMode?: string;
    runtime?: string | null;
    outputKeys?: string[];
  },
): CompositionPlan {
  const stepId = `node_${newId("n").slice(0, 10)}`;
  const step: CompositionStep = {
    stepId,
    resourceId: input.resourceId,
    resourceType: input.resourceType,
    title: input.title,
    consumeMode: input.consumeMode ?? (input.resourceType === "action" ? "invoke" : "query"),
    dependsOn: [],
    inputMapping: [],
    outputKeys: input.outputKeys ?? ["*"],
    runtime: input.runtime ?? null,
    permission: { requiresConfirmation: false, destructive: false, risk: null },
    verification: [],
    recovery: { allowRetry: true, alternativeResourceIds: [] },
    parallelGroup: 0,
    reason: "manual graph add",
    position: {
      x: 40 + (plan.steps.length % 4) * 160,
      y: 40 + Math.floor(plan.steps.length / 4) * 80,
    },
  };
  return { ...plan, steps: recomputeParallelGroups([...plan.steps, step]) };
}

export function removeCompositionStep(plan: CompositionPlan, stepId: string): CompositionPlan {
  const steps = plan.steps
    .filter((step) => step.stepId !== stepId)
    .map((step) => ({
      ...step,
      dependsOn: step.dependsOn.filter((dep) => dep !== stepId),
      inputMapping: step.inputMapping.filter((map) => map.fromStepId !== stepId),
    }));
  return { ...plan, steps: recomputeParallelGroups(steps) };
}

export function connectCompositionSteps(
  plan: CompositionPlan,
  fromStepId: string,
  toStepId: string,
  mapping?: IoMapping,
): CompositionPlan {
  if (fromStepId === toStepId) throw new Error("self_edge_forbidden");
  const from = plan.steps.find((s) => s.stepId === fromStepId);
  const to = plan.steps.find((s) => s.stepId === toStepId);
  if (!from || !to) throw new Error("step_not_found");

  const io: IoMapping = mapping ?? { fromStepId, fromKey: "*", toKey: "*" };
  const steps = plan.steps.map((step) => {
    if (step.stepId !== toStepId) return step;
    const dependsOn = step.dependsOn.includes(fromStepId) ? step.dependsOn : [...step.dependsOn, fromStepId];
    const inputMapping = [
      ...step.inputMapping.filter((row) => !(row.fromStepId === fromStepId && row.toKey === io.toKey)),
      { ...io, fromStepId },
    ];
    return { ...step, dependsOn, inputMapping };
  });

  const next = { ...plan, steps: recomputeParallelGroups(steps) };
  const validation = validateCompositionPlan(next);
  if (!validation.ok && validation.errors.some((e) => e.startsWith("cycle:"))) {
    throw new Error(validation.errors.find((e) => e.startsWith("cycle:")) ?? "cycle");
  }
  return next;
}

export function disconnectCompositionSteps(
  plan: CompositionPlan,
  fromStepId: string,
  toStepId: string,
): CompositionPlan {
  const steps = plan.steps.map((step) => {
    if (step.stepId !== toStepId) return step;
    return {
      ...step,
      dependsOn: step.dependsOn.filter((dep) => dep !== fromStepId),
      inputMapping: step.inputMapping.filter((map) => map.fromStepId !== fromStepId),
    };
  });
  return { ...plan, steps: recomputeParallelGroups(steps) };
}

export function emptyCompositionPlan(utterance = ""): CompositionPlan {
  return {
    planId: newId("cplan"),
    utterance,
    steps: [],
    notes: ["manual composition graph"],
    schemaWarnings: [],
    discoverySource: "files",
  };
}

export { NODE_W, NODE_H };
