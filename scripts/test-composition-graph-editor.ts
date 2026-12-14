import assert from "node:assert/strict";
import {
  addCompositionStep,
  connectCompositionSteps,
  disconnectCompositionSteps,
  emptyCompositionPlan,
  ensurePlanLayout,
  moveCompositionStep,
  removeCompositionStep,
} from "../lib/resource-composition/graph-editor";
import { validateCompositionPlan } from "../lib/resource-composition/validate";

function main(): void {
  let plan = emptyCompositionPlan("graph edit");
  plan = addCompositionStep(plan, {
    resourceId: "action:a",
    resourceType: "action",
    title: "Fetch",
    consumeMode: "invoke",
  });
  plan = addCompositionStep(plan, {
    resourceId: "action:b",
    resourceType: "action",
    title: "Write",
    consumeMode: "invoke",
  });
  assert.equal(plan.steps.length, 2);
  assert.ok(plan.steps.every((s) => s.position));

  const a = plan.steps[0]!.stepId;
  const b = plan.steps[1]!.stepId;
  plan = connectCompositionSteps(plan, a, b);
  assert.ok(plan.steps.find((s) => s.stepId === b)?.dependsOn.includes(a));
  assert.equal(plan.steps.find((s) => s.stepId === b)?.parallelGroup, 1);

  const validation = validateCompositionPlan(plan);
  assert.equal(validation.ok, true);

  plan = moveCompositionStep(plan, a, { x: 10, y: 20 });
  assert.deepEqual(plan.steps.find((s) => s.stepId === a)?.position, { x: 10, y: 20 });

  plan = disconnectCompositionSteps(plan, a, b);
  assert.equal(plan.steps.find((s) => s.stepId === b)?.dependsOn.length, 0);

  plan = connectCompositionSteps(plan, a, b);
  assert.throws(() => connectCompositionSteps(plan, b, a));

  plan = removeCompositionStep(plan, a);
  assert.equal(plan.steps.length, 1);
  assert.ok(!plan.steps[0]!.dependsOn.includes(a));

  const laid = ensurePlanLayout(emptyCompositionPlan());
  assert.equal(laid.steps.length, 0);

  console.log("test-composition-graph-editor: ok");
}

main();
