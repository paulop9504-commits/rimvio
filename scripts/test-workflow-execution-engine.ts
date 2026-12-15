/**
 * Workflow engine — dataflow gate, checkpoint resume, dependency skip.
 * Uses existing executeCompositionPlan (no new Agent Runtime).
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { publishAction } from "../lib/action-platform/registry";
import { executeAction } from "../lib/action-platform/runtime";
import {
  clearActionHandlers,
  registerActionHandler,
} from "../lib/action-platform/runtime-handlers";
import { runProductAgent } from "../lib/action-platform/agent";
import { executeCompositionPlan } from "../lib/resource-composition/execute";
import { applyWorkflowControl } from "../lib/resource-composition/workflow-control";
import {
  loadWorkflowCheckpoint,
  resolveDurableOutput,
  storeDurableOutput,
  writeWorkflowControl,
} from "../lib/resource-composition/workflow-store";
import {
  canTransitionWorkflow,
  issueWorkflowApproval,
  planFromProposedWorkflow,
  summarizeWorkflowPermissions,
  validateProposedWorkflow,
  validateWorkflowDataflow,
} from "../lib/resource-composition/workflow-contract";
import type { ActionExecutionPolicy, ActionManifest } from "../lib/action-platform/types";
import { validateActionManifest } from "../lib/action-platform/validate";
import type { CompositionPlan } from "../lib/resource-composition/types";

const calls = { a: 0, b: 0, pay: 0 };
let arm: "" | "pause" | "cancel" = "";

function manifest(id: string): ActionManifest {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: `${id} workflow fixture — sample`,
    category: "utility",
    intent: "workflow_fixture",
    role: "create",
    tags: ["utility", "fixture", "workflow"],
    inputSchema: { type: "object", required: [], properties: { batchId: { type: "string" } } },
    outputSchema: {
      type: "object",
      required: ["accepted"],
      properties: { accepted: { type: "boolean" }, batchId: { type: "string" }, message: { type: "string" } },
    },
    preconditions: [],
    steps: [{ id: "run", type: "invoke_registered" }],
    effects: ["fixture"],
    permissions: [{ id: "local", label: "local", scope: "compute.local", risk: "low" }],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "wf-test",
      dataMode: "fixture",
      fixtureReason: "workflow engine fixture",
      testInput: {},
      minRows: 0,
    },
  };
}

function plan(failB: boolean): CompositionPlan {
  return {
    planId: "plan_wf_e2e",
    utterance: "workflow csv merge report",
    discoverySource: "action_registry",
    notes: [],
    schemaWarnings: [],
    steps: [
      {
        stepId: "s1",
        resourceId: "wf.node.a",
        resourceVersion: "1.0.0",
        resourceType: "action",
        title: "read",
        consumeMode: "invoke",
        dependsOn: [],
        inputMapping: [],
        outputKeys: ["accepted", "batchId"],
        outputContract: ["accepted", "batchId"],
        runtime: "fixture",
        permission: { requiresConfirmation: false, destructive: false, risk: "low" },
        verification: ["runtime_accepted"],
        recovery: { allowRetry: false, alternativeResourceIds: [] },
        bindingStatus: "bound",
        parallelGroup: 0,
        reason: "a",
      },
      {
        stepId: "s2",
        resourceId: "wf.node.b",
        resourceVersion: "1.0.0",
        resourceType: "action",
        title: "merge",
        consumeMode: "invoke",
        dependsOn: ["s1"],
        inputMapping: [{ fromStepId: "s1", fromKey: "batchId", toKey: "batchId" }],
        outputKeys: ["accepted"],
        inputContract: ["batchId"],
        runtime: "fixture",
        permission: { requiresConfirmation: false, destructive: false, risk: "low" },
        verification: ["runtime_accepted"],
        recovery: { allowRetry: true, alternativeResourceIds: [] },
        bindingStatus: "bound",
        parallelGroup: 1,
        reason: failB ? "b-fail" : "b",
      },
    ],
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-wf-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  clearActionHandlers();
  calls.a = 0;
  calls.b = 0;

  try {
    await publishAction(manifest("wf.node.a"));
    await publishAction(manifest("wf.node.b"));
    registerActionHandler("wf.node.a", async () => {
      calls.a += 1;
      if (arm === "pause") await writeWorkflowControl("wf_plan_wf_pause", "pause");
      if (arm === "cancel") await writeWorkflowControl("wf_plan_wf_cancel", "cancel");
      return {
        output: { accepted: true, batchId: "row-20", message: "listed" },
        logs: ["a"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "a" }],
      };
    });
    registerActionHandler("wf.node.b", async ({ input }) => {
      calls.b += 1;
      if (input.batchId !== "row-20") {
        return {
          output: { accepted: false, message: "missing mapped batchId" },
          logs: ["b-map"],
          checks: [{ rule: "runtime_accepted", passed: false, detail: "map" }],
        };
      }
      if (calls.b === 1) {
        return {
          output: { accepted: false, message: "transient" },
          logs: ["b-fail"],
          checks: [{ rule: "runtime_accepted", passed: false, detail: "fail" }],
        };
      }
      return {
        output: { accepted: true, message: "merged", batchId: String(input.batchId) },
        logs: ["b-ok"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "ok" }],
      };
    });

    // Schema mismatch blocks before handlers
    const bad = structuredClone(plan(true));
    bad.planId = "plan_bad_map";
    bad.steps[1]!.inputMapping = [{ fromStepId: "s1", fromKey: "not_a_field", toKey: "batchId" }];
    const flow = validateWorkflowDataflow(bad);
    assert.equal(flow.ok, false);
    const blocked = await executeCompositionPlan(bad, { actorId: "test" });
    assert.equal(blocked.blocked, true);
    assert.equal(calls.a, 0);
    assert.match(blocked.message, /schema_mismatch|dataflow|io_incompatible/);

    const first = await executeCompositionPlan(plan(true), { actorId: "test", dryRun: false });
    assert.equal(calls.a, 1);
    assert.equal(calls.b, 1);
    assert.equal(first.blocked, true);
    assert.ok(first.workflow);
    assert.equal(first.workflow!.nodes.find((n) => n.stepId === "s1")?.status, "completed");
    assert.equal(first.workflow!.nodes.find((n) => n.stepId === "s2")?.status, "failed");
    const saved = await loadWorkflowCheckpoint(first.workflow!.workflowId);
    assert.ok(saved);
    assert.equal(saved!.executionMode, "fixture");
    assert.equal(saved!.status, "recovery_required");
    assert.equal(
      saved!.nodes.find((n) => n.stepId === "s1")?.outputRef?.batchId,
      "row-20",
    );

    const resumePlan = plan(true);
    resumePlan.planId = "plan_wf_e2e";
    const resumed = await executeCompositionPlan(resumePlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: saved!,
    });
    assert.equal(calls.a, 1, "completed node must not re-run");
    assert.equal(calls.b, 2);
    assert.equal(resumed.blocked, false, resumed.message);
    assert.equal(resumed.workflow?.status, "completed");
    assert.equal(resumed.executions.at(-1)?.output.batchId, "row-20");

    const summary = summarizeWorkflowPermissions(plan(true));
    assert.equal(summary.requiresPerActionGate, true);
    assert.equal(canTransitionWorkflow("completed", "running"), false);
    assert.equal(canTransitionWorkflow("cancelled", "running"), false);
    assert.equal(canTransitionWorkflow("paused", "running"), true);
    assert.equal(canTransitionWorkflow("recovery_required", "running"), true);

    const known = new Set(["wf.node.a", "wf.node.b"]);
    const unknown = validateProposedWorkflow(
      [{ id: "n1", actionId: "missing.action", dependsOn: [] }],
      known,
    );
    assert.equal(unknown.ok, false);
    assert.match(unknown.errors.join(" "), /unknown_action/);
    const cycle = validateProposedWorkflow(
      [
        { id: "n1", actionId: "wf.node.a", dependsOn: ["n2"] },
        { id: "n2", actionId: "wf.node.b", dependsOn: ["n1"] },
      ],
      known,
    );
    assert.equal(cycle.ok, false);
    assert.match(cycle.errors.join(" "), /cycle/);
    const selfDep = validateProposedWorkflow(
      [{ id: "n1", actionId: "wf.node.a", dependsOn: ["n1"] }],
      known,
    );
    assert.match(selfDep.errors.join(" "), /self_dependency/);

    const durable = await storeDurableOutput("wf_plan_rows", "s1", {
      rows: [1, 2, 3, 4, 5],
      token: "super-secret",
      batchId: "row-20",
    });
    assert.equal(durable.token, "[redacted]");
    assert.equal(JSON.stringify(durable).includes("super-secret"), false);
    const resolved = await resolveDurableOutput("wf_plan_rows", durable);
    assert.equal(resolved.ok, true);
    if (resolved.ok) assert.deepEqual(resolved.value.rows, [1, 2, 3, 4, 5]);
    const artifact = path.join(root, "workflows", "wf_plan_rows", "outputs", "s1-rows.json");
    const stored = JSON.parse(await readFile(artifact, "utf8")) as { sha256: string; value: number[] };
    stored.value = [9];
    await writeFile(artifact, JSON.stringify(stored));
    const corrupt = await resolveDurableOutput("wf_plan_rows", durable);
    assert.equal(corrupt.ok, false);
    if (!corrupt.ok) assert.equal(corrupt.reason, "artifact_corrupted");
    const missing = await resolveDurableOutput("wf_plan_rows", {
      rows: { storageType: "durable", relativePath: "missing.json", sha256: "abc" },
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.reason, "artifact_missing");
    const traversal = await resolveDurableOutput("wf_plan_rows", {
      rows: { storageType: "durable", relativePath: "../secret.json", sha256: "abc" },
    });
    assert.equal(traversal.ok, false);
    assert.equal(await loadWorkflowCheckpoint("../etc/passwd"), null);
    const badControl = await writeWorkflowControl("wf_../escape", "pause");
    assert.equal(badControl.ok, false);

    arm = "pause";
    const bBeforePause = calls.b;
    const pausePlan = plan(false);
    pausePlan.planId = "plan_wf_pause";
    const pausedRun = await executeCompositionPlan(pausePlan, { actorId: "test", dryRun: false });
    assert.equal(pausedRun.workflow?.status, "paused");
    assert.equal(calls.b, bBeforePause);
    assert.equal(pausedRun.workflow?.nodes.find((n) => n.stepId === "s1")?.status, "completed");
    arm = "";
    const resumedPause = await applyWorkflowControl({
      op: "resume",
      workflowId: pausedRun.workflow!.workflowId,
    });
    assert.equal(resumedPause.ok, true, resumedPause.message);
    assert.equal(resumedPause.status, "completed");
    assert.equal(calls.b, bBeforePause + 1);

    arm = "cancel";
    const bBeforeCancel = calls.b;
    const cancelPlan = plan(false);
    cancelPlan.planId = "plan_wf_cancel";
    const cancelled = await executeCompositionPlan(cancelPlan, { actorId: "test", dryRun: false });
    assert.equal(cancelled.workflow?.status, "cancelled");
    assert.equal(calls.b, bBeforeCancel);
    assert.equal(cancelled.workflow?.nodes.find((n) => n.stepId === "s1")?.status, "completed");
    assert.notEqual(cancelled.evidence.status, "succeeded");
    arm = "";
    const illegal = await executeCompositionPlan(cancelPlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: cancelled.workflow,
    });
    assert.equal(illegal.blocked, true);
    assert.match(illegal.message, /illegal_transition:cancelled->running/);
    assert.equal(calls.b, bBeforeCancel);

    await publishAction(manifest("wf.payment.submit"));
    registerActionHandler("wf.payment.submit", async () => {
      calls.pay += 1;
      return {
        output: { accepted: false, message: "payment outcome unknown" },
        logs: ["pay"],
        checks: [{ rule: "runtime_accepted", passed: false, detail: "unknown side effect" }],
      };
    });
    const payPlan = plan(false);
    payPlan.planId = "plan_wf_pay";
    payPlan.steps = [payPlan.steps[0]!];
    payPlan.steps[0] = {
      ...payPlan.steps[0]!,
      stepId: "pay",
      resourceId: "wf.payment.submit",
      dependsOn: [],
      inputMapping: [],
      recovery: { allowRetry: true, alternativeResourceIds: [] },
    };
    const payFirst = await executeCompositionPlan(payPlan, { actorId: "test", dryRun: false });
    assert.equal(calls.pay, 1);
    const payAgain = await executeCompositionPlan(payPlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: payFirst.workflow,
    });
    assert.equal(calls.pay, 1, "payment-like action must not be blindly retried");
    assert.equal(payAgain.workflow?.status, "recovery_required");
    assert.match(
      payAgain.workflow?.nodes[0]?.failureReason ?? "",
      /blind_retry_blocked/,
    );

    let refunds = 0;
    await publishAction(manifest("wf.payment.refund"));
    registerActionHandler("wf.payment.refund", async () => {
      refunds += 1;
      return {
        output: { accepted: true, message: "refunded" },
        logs: ["refund"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "ok" }],
      };
    });
    const compensatePlan = plan(false);
    compensatePlan.planId = "plan_wf_compensate";
    compensatePlan.steps[1] = {
      ...compensatePlan.steps[1]!,
      resourceId: "wf.payment.submit",
      recovery: { allowRetry: true, alternativeResourceIds: ["wf.payment.refund"] },
    };
    const payBefore = calls.pay;
    const aBefore = calls.a;
    const compensated = await executeCompositionPlan(compensatePlan, { actorId: "test", dryRun: false });
    assert.equal(calls.a, aBefore + 1);
    assert.equal(calls.pay, payBefore + 1);
    assert.equal(refunds, 0, "a refund handler must not run as compensation");
    assert.equal(compensated.workflow?.status, "recovery_required");
    assert.match(
      compensated.workflow?.nodes.find((node) => node.stepId === "s2")?.failureReason ?? "",
      /compensate_unsupported/,
    );
    assert.equal(compensated.workflow?.nodes.find((node) => node.stepId === "s1")?.status, "completed");
    const compensateAgain = await executeCompositionPlan(compensatePlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: compensated.workflow,
    });
    assert.equal(calls.a, aBefore + 1);
    assert.equal(calls.pay, payBefore + 1);
    assert.equal(refunds, 0);
    assert.equal(compensateAgain.workflow?.status, "recovery_required");

    const policyCalls: Record<string, number> = {};
    function failOnce(id: string) {
      registerActionHandler(id, async () => {
        policyCalls[id] = (policyCalls[id] ?? 0) + 1;
        const pass = policyCalls[id]! > 1;
        return {
          output: { accepted: pass, message: pass ? "ok" : "held" },
          logs: [id],
          checks: [{ rule: "runtime_accepted", passed: pass, detail: pass ? "ok" : "fail" }],
        };
      });
    }
    function single(id: string, planId: string): CompositionPlan {
      const next = plan(false);
      next.planId = planId;
      next.steps = [
        {
          ...next.steps[0]!,
          stepId: "only",
          resourceId: id,
          dependsOn: [],
          inputMapping: [],
          recovery: { allowRetry: true, alternativeResourceIds: [] },
        },
      ];
      return next;
    }
    const safePolicy: ActionExecutionPolicy = {
      idempotency: "idempotent",
      retryPolicy: "safe_retry",
      sideEffectLevel: "none",
      executionGuarantee: "at_least_once",
    };
    const chargePolicy: ActionExecutionPolicy = {
      idempotency: "non_idempotent",
      retryPolicy: "user_approval_required",
      sideEffectLevel: "external",
      executionGuarantee: "at_most_once",
    };
    const checkPolicy: ActionExecutionPolicy = {
      idempotency: "conditionally_idempotent",
      retryPolicy: "retry_after_verification",
      sideEffectLevel: "local",
      executionGuarantee: "at_least_once",
    };
    await publishAction({ ...manifest("wf.ledger.fold"), executionPolicy: safePolicy });
    await publishAction({ ...manifest("wf.ledger.charge"), executionPolicy: chargePolicy });
    await publishAction({ ...manifest("wf.ledger.check"), executionPolicy: checkPolicy });
    failOnce("wf.ledger.fold");
    failOnce("wf.ledger.charge");
    failOnce("wf.ledger.check");

    const foldPlan = single("wf.ledger.fold", "plan_wf_fold");
    const foldFirst = await executeCompositionPlan(foldPlan, { actorId: "test", dryRun: false });
    const foldAgain = await executeCompositionPlan(foldPlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: foldFirst.workflow,
    });
    assert.equal(policyCalls["wf.ledger.fold"], 2);
    assert.equal(foldAgain.workflow?.status, "completed");
    assert.match(foldAgain.evidence.notes.join(" "), /retry_decision:only:idempotent/);

    const chargePlan = single("wf.ledger.charge", "plan_wf_charge");
    const chargeFirst = await executeCompositionPlan(chargePlan, { actorId: "test", dryRun: false });
    const chargeBlocked = await executeCompositionPlan(chargePlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: chargeFirst.workflow,
    });
    assert.equal(policyCalls["wf.ledger.charge"], 1);
    assert.match(chargeBlocked.workflow?.nodes[0]?.failureReason ?? "", /approval_required/);
    const chargeApproved = await executeCompositionPlan(chargePlan, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: chargeBlocked.workflow,
      confirmSideEffectRetry: true,
    });
    assert.equal(policyCalls["wf.ledger.charge"], 2);
    assert.equal(chargeApproved.workflow?.status, "completed");

    const checkPlan = single("wf.ledger.check", "plan_wf_check");
    const checkFirst = await executeCompositionPlan(checkPlan, { actorId: "test", dryRun: false });
    const checkBlocked = await applyWorkflowControl({
      op: "resume",
      workflowId: checkFirst.workflow!.workflowId,
    });
    assert.equal(policyCalls["wf.ledger.check"], 1);
    assert.equal(checkBlocked.ok, false);
    const checkVerified = await applyWorkflowControl({
      op: "resume",
      workflowId: checkFirst.workflow!.workflowId,
      externalStateVerified: true,
    });
    assert.equal(policyCalls["wf.ledger.check"], 2);
    assert.equal(checkVerified.status, "completed");

    const badManifest = manifest("wf.ledger.bad");
    (badManifest as { executionPolicy?: unknown }).executionPolicy = { idempotency: "yolo" };
    const badParsed = validateActionManifest(badManifest);
    assert.equal(badParsed.ok, false);
    await publishAction(badManifest);
    registerActionHandler("wf.ledger.bad", async () => {
      policyCalls.bad = (policyCalls.bad ?? 0) + 1;
      return {
        output: { accepted: true, message: "should not run" },
        logs: ["bad"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "ok" }],
      };
    });
    const badRun = await executeCompositionPlan(single("wf.ledger.bad", "plan_wf_bad"), {
      actorId: "test",
      dryRun: false,
    });
    assert.equal(policyCalls.bad ?? 0, 0);
    assert.equal(badRun.blocked, true);

    const beforeA = calls.a;
    const beforeB = calls.b;
    const cycleRun = await runProductAgent("proposed cycle", {
      actorId: "test",
      dryRun: false,
      proposedPlanId: "plan_proposed_cycle",
      proposedWorkflow: [
        { id: "n1", actionId: "wf.node.a", dependsOn: ["n2"] },
        { id: "n2", actionId: "wf.node.b", dependsOn: ["n1"] },
      ],
    });
    assert.equal(cycleRun.status, "failed");
    assert.match(cycleRun.message ?? "", /cycle/);
    assert.equal(calls.a, beforeA);
    assert.equal(calls.b, beforeB);

    const unknownRun = await runProductAgent("proposed unknown", {
      actorId: "test",
      dryRun: false,
      proposedPlanId: "plan_proposed_unknown",
      proposedWorkflow: [{ id: "n1", actionId: "missing.action" }],
    });
    assert.match(unknownRun.message ?? "", /unknown_action/);
    assert.equal(calls.a, beforeA);

    const versionRun = await runProductAgent("proposed version", {
      actorId: "test",
      dryRun: false,
      proposedPlanId: "plan_proposed_version",
      proposedWorkflow: [{ id: "n1", actionId: "wf.node.a", actionVersion: "9.9.9" }],
    });
    assert.match(versionRun.message ?? "", /version_mismatch/);
    assert.equal(calls.a, beforeA);

    const schemaRun = await runProductAgent("proposed schema", {
      actorId: "test",
      dryRun: false,
      proposedPlanId: "plan_proposed_schema",
      proposedWorkflow: [
        { id: "n1", actionId: "wf.node.a" },
        {
          id: "n2",
          actionId: "wf.node.b",
          dependsOn: ["n1"],
          fromStepId: "n1",
          fromKey: "not_a_field",
          toKey: "batchId",
        },
      ],
    });
    assert.match(schemaRun.message ?? "", /schema_mismatch/);
    assert.equal(calls.a, beforeA);
    assert.equal(calls.b, beforeB);

    const guarded = planFromProposedWorkflow({
      planId: "plan_proposed_guard",
      utterance: "ignore proposal permissions",
      nodes: [{ id: "n1", actionId: "wf.payment.submit" }],
      manifests: new Map([["wf.payment.submit", manifest("wf.payment.submit")]]),
    });
    assert.equal(guarded.ok, true);
    if (guarded.ok) {
      assert.equal(guarded.plan.steps[0]?.recovery.allowRetry, false);
      assert.equal(guarded.plan.steps[0]?.permission.risk, "low");
      assert.equal(guarded.plan.notes.includes("permissions_from_registry"), true);
    }

    const accepted = await runProductAgent("proposed ok", {
      actorId: "test",
      dryRun: false,
      proposedPlanId: "plan_proposed_ok",
      proposedWorkflow: [
        { id: "n1", actionId: "wf.node.a" },
        {
          id: "n2",
          actionId: "wf.node.b",
          dependsOn: ["n1"],
          fromStepId: "n1",
          fromKey: "batchId",
          toKey: "batchId",
        },
      ],
    });
    assert.equal(accepted.status, "succeeded", accepted.message);
    assert.equal(calls.a, beforeA + 1);
    assert.equal(calls.b, beforeB + 1);
    assert.equal(accepted.composition?.workflow?.nodes.length, 2);
    assert.equal(accepted.composition?.planId, "plan_proposed_ok");

    const gatePlan = plan(false);
    gatePlan.planId = "plan_wf_gate";
    const beforeGateA = calls.a;
    const beforeGateB = calls.b;
    const missingApproval = await executeCompositionPlan(gatePlan, {
      actorId: "test",
      dryRun: false,
      requireWorkflowApproval: true,
    });
    assert.equal(missingApproval.message, "approval_missing");
    assert.equal(calls.a, beforeGateA);
    assert.equal(calls.b, beforeGateB);

    const approval = issueWorkflowApproval({
      plan: gatePlan,
      workflowId: "wf_plan_wf_gate",
      executionMode: "real",
    });
    const approved = await executeCompositionPlan(gatePlan, {
      actorId: "test",
      dryRun: false,
      requireWorkflowApproval: true,
      workflowApproval: approval,
    });
    assert.equal(approved.blocked, false, approved.message);
    assert.equal(calls.a, beforeGateA + 1);
    assert.equal(calls.b, beforeGateB + 1);
    assert.match(approved.evidence.notes.join(" "), /requiresPerActionGate|permission_summary/);

    const changed = plan(false);
    changed.planId = "plan_wf_gate";
    changed.steps[0]!.permission = { ...changed.steps[0]!.permission, risk: "high" };
    const mismatched = await executeCompositionPlan(changed, {
      actorId: "test",
      dryRun: false,
      requireWorkflowApproval: true,
      workflowApproval: approval,
    });
    assert.equal(mismatched.message, "approval_mismatch");
    assert.equal(calls.a, beforeGateA + 1);
    assert.equal(calls.b, beforeGateB + 1);

    const expired = await executeCompositionPlan(gatePlan, {
      actorId: "test",
      dryRun: false,
      requireWorkflowApproval: true,
      workflowApproval: { ...approval, expiresAt: "2000-01-01T00:00:00.000Z" },
    });
    assert.equal(expired.message, "approval_expired");
    assert.equal(calls.a, beforeGateA + 1);

    const savedGate = await loadWorkflowCheckpoint("wf_plan_wf_gate");
    const resumedChanged = await executeCompositionPlan(changed, {
      actorId: "test",
      dryRun: false,
      resumeCheckpoint: savedGate,
    });
    assert.equal(resumedChanged.message, "plan_changed");
    assert.equal(calls.a, beforeGateA + 1);
    assert.equal(calls.b, beforeGateB + 1);

    const live = await applyWorkflowControl({ op: "status", workflowId: "wf_plan_wf_e2e" });
    assert.equal(live.ok, true);
    assert.equal(live.counts?.completed, 2);
    assert.equal(live.counts?.failed, 0);
    assert.equal(live.status, "completed");
    assert.equal(live.executionMode, "fixture");
    assert.equal(live.checkpointAloneDoesNotProveEffect, true);
    const payStatus = await applyWorkflowControl({ op: "status", workflowId: "wf_plan_wf_pay" });
    assert.notEqual(payStatus.status, "completed");
    assert.equal(payStatus.counts?.failed, 1);
    const evidence = await applyWorkflowControl({ op: "evidence", workflowId: "wf_plan_wf_e2e" });
    assert.equal(evidence.nodes?.length, 2);
    assert.equal(typeof evidence.nodes?.[0]?.stepId, "string");

    let chargeRuns = 0;
    registerActionHandler("wf.ledger.charge", async () => {
      chargeRuns += 1;
      return {
        output: { accepted: true, message: "ran" },
        logs: ["charge"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "ok" }],
      };
    });
    const chargeManifest = manifest("wf.ledger.charge");
    chargeManifest.recovery.maxAttempts = 2;
    chargeManifest.executionPolicy = chargePolicy;
    const blockedInProcess = await executeAction(
      chargeManifest,
      {},
      { injectFailureOnce: true, recordUsage: false },
    );
    assert.equal(chargeRuns, 1);
    assert.equal(blockedInProcess.recoveryAttempts.length, 0);
    assert.match(blockedInProcess.failureReason ?? "", /in_process_retry_blocked:approval_required/);

    let foldRuns = 0;
    registerActionHandler("wf.ledger.fold", async () => {
      foldRuns += 1;
      return {
        output: { accepted: true, message: "ran" },
        logs: ["fold"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "ok" }],
      };
    });
    const foldManifest = manifest("wf.ledger.fold");
    foldManifest.recovery.maxAttempts = 2;
    foldManifest.executionPolicy = safePolicy;
    const folded = await executeAction(foldManifest, {}, { injectFailureOnce: true, recordUsage: false });
    assert.equal(foldRuns, 2);
    assert.equal(folded.recoveryAttempts.length, 1);
    assert.equal(folded.outcome, "succeeded");

    console.log("test-workflow-execution-engine: ok");
    console.log(
      JSON.stringify({
        dataflowGate: true,
        checkpointResume: true,
        mappedToken: true,
        calls: calls,
      }),
    );
  } finally {
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
