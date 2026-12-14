import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { runProductAgent } from "../lib/action-platform/agent";
import { composeFromDiscovery } from "../lib/resource-composition/compose";
import { validateCompositionPlan } from "../lib/resource-composition/validate";
import { executeCompositionPlan } from "../lib/resource-composition/execute";
import { readCompositionEvidence } from "../lib/resource-composition/evidence";
import { putResourceRelation } from "../lib/resource-composition/alternatives";
import { hubPostgresAvailable } from "../lib/hub-resource-db/sync";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-comp-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    assert.equal(hubPostgresAvailable(), false);

    const cycle = validateCompositionPlan({
      planId: "bad",
      utterance: "x",
      discoverySource: "files",
      notes: [],
      schemaWarnings: [],
      steps: [
        {
          stepId: "a",
          resourceId: "r1",
          resourceType: "action",
          title: "a",
          consumeMode: "invoke",
          dependsOn: ["b"],
          inputMapping: [],
          outputKeys: [],
          runtime: "fixture",
          permission: { requiresConfirmation: false, destructive: false, risk: null },
          verification: [],
          recovery: { allowRetry: false, alternativeResourceIds: [] },
          parallelGroup: 0,
          reason: "t",
        },
        {
          stepId: "b",
          resourceId: "r2",
          resourceType: "action",
          title: "b",
          consumeMode: "invoke",
          dependsOn: ["a"],
          inputMapping: [],
          outputKeys: [],
          runtime: "fixture",
          permission: { requiresConfirmation: false, destructive: false, risk: null },
          verification: [],
          recovery: { allowRetry: false, alternativeResourceIds: [] },
          parallelGroup: 0,
          reason: "t",
        },
      ],
    });
    assert.equal(cycle.ok, false);
    assert.ok(cycle.errors.some((e) => e.startsWith("cycle")));

    const productInvoke = validateCompositionPlan({
      planId: "prod",
      utterance: "buy",
      discoverySource: "files",
      notes: [],
      schemaWarnings: [],
      steps: [
        {
          stepId: "p1",
          resourceId: "listing",
          resourceType: "product",
          title: "AirPods",
          consumeMode: "invoke",
          dependsOn: [],
          inputMapping: [],
          outputKeys: [],
          runtime: null,
          permission: { requiresConfirmation: false, destructive: false, risk: null },
          verification: [],
          recovery: { allowRetry: false, alternativeResourceIds: [] },
          parallelGroup: 0,
          reason: "bad",
        },
      ],
    });
    assert.equal(productInvoke.ok, false);
    assert.ok(productInvoke.errors.some((e) => e.startsWith("product_not_invokable")));

    const utterance = "삼성전자 주가 엑셀로 만들어줘";
    const actionHits = await discoverHubActions(utterance);
    assert.ok(actionHits.length > 0, "builtin stock/xlsx actions expected");

    await putResourceRelation({
      fromFileKey: actionHits[0]!.action.id,
      toFileKey: actionHits[0]!.action.id,
      kind: "compatible_with",
    });

    const plan = await composeFromDiscovery({
      utterance,
      actionHits,
      resourceHits: [],
      discoverySource: "action_registry",
    });
    assert.ok(plan.steps.some((s) => s.resourceType === "action"));
    const validation = validateCompositionPlan(plan);
    assert.equal(validation.ok, true, validation.errors.join("; "));

    const ran = await executeCompositionPlan(plan, {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.ok(ran.evidence.id.startsWith("cev_"));
    const stored = await readCompositionEvidence(ran.evidence.id);
    assert.ok(stored);
    assert.equal(stored!.planId, plan.planId);

    // Main Agent vertical: Discovery → Composition → Runtime → Evidence
    const agent = await runProductAgent(utterance, {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.ok(agent.composition?.planId);
    assert.ok(agent.composition?.evidenceId);
    assert.equal(agent.spineEntered, true);
    assert.ok(agent.phases.some((p) => p.id === "spine"));
    assert.ok(agent.phases.some((p) => p.id === "resource_discover"));
    assert.ok(agent.phases.some((p) => p.id === "compose"));
    assert.ok(agent.evidenceIds.length >= 1);

    console.log(
      `test-resource-composition: ok (agent status=${agent.status} composition=${agent.composition?.evidenceId}; postgres skipped)`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
