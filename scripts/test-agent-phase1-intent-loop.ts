/**
 * Phase 1 — IntentPlan · Task Graph · Need binding · replan 1틱 · miss honesty.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  looksLikeInventedActionId,
  parseIntent,
} from "../lib/action-platform/discovery";
import { runProductAgent } from "../lib/action-platform/agent";
import { publishAction } from "../lib/action-platform/registry";
import {
  clearActionHandlers,
  registerActionHandler,
} from "../lib/action-platform/runtime-handlers";
import type { ActionManifest } from "../lib/action-platform/types";
import { SPINE_LEGACY_INGRESS } from "../lib/workstream/agent-spine-law";
import { putResourceRelation } from "../lib/resource-composition/alternatives";
import {
  annotatePlanWithIntent,
  bindDiscoveryToTaskGraph,
  buildTaskGraphFromIntent,
} from "../lib/resource-composition/task-graph";
import { validateCompositionPlan } from "../lib/resource-composition/validate";
import { executeCompositionPlan } from "../lib/resource-composition/execute";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { composeFromDiscovery } from "../lib/resource-composition/compose";

const FAIL_ID = "test.phase1-fail";
const OK_ID = "test.phase1-ok";

function miniManifest(id: string, name: string): ActionManifest {
  return {
    id,
    name,
    version: "1.0.0",
    description: `${name} — Phase1 fixture`,
    category: "utility",
    intent: "test_phase1_recovery",
    tags: ["utility", "test", "fixture", "phase1"],
    role: "verify",
    inputSchema: { type: "object", required: [], properties: {} },
    outputSchema: {
      type: "object",
      required: ["accepted"],
      properties: { accepted: { type: "boolean" }, message: { type: "string" } },
    },
    preconditions: [],
    steps: [{ id: "run", type: "invoke_registered" }],
    effects: ["test"],
    permissions: [{ id: "local", label: "local", scope: "compute.local", risk: "low" }],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "fallback_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema", "data_mode"] },
    dependencies: [],
    metadata: {
      creatorId: "phase1-test",
      dataMode: "fixture",
      fixtureReason: "phase1 replan fixture",
      testInput: {},
      minRows: 0,
      discoverySynonyms: ["phase1", "verify recovery"],
    },
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-phase1-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  clearActionHandlers();

  try {
    assert.ok((SPINE_LEGACY_INGRESS as readonly string[]).includes("action-platform"));

    // --- IntentPlan: structure + no Action id invention ---
    const paint = parseIntent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘");
    assert.ok(paint.needs.includes("desktop_drawing"));
    assert.ok(paint.outputs.includes("image"));
    assert.equal(paint.constraints.color, "red");
    assert.equal(paint.constraints.subject, "rocket");
    assert.ok(paint.successCriteria.length > 0);
    assert.ok(paint.preferredRoles.includes("interact"));
    for (const need of paint.needs) {
      assert.equal(looksLikeInventedActionId(need), false, `need must not look like Action id: ${need}`);
    }
    assert.ok(!paint.needs.some((n) => n.includes("paint.draw")));
    assert.ok(!JSON.stringify(paint).includes("paint.draw_rocket"));

    const stock = parseIntent("삼성전자 주가 엑셀로 만들어줘");
    assert.ok(stock.needs.includes("market_data") || stock.needs.includes("xlsx"));
    assert.ok(stock.outputs.includes("xlsx"));

    // --- Unbound Task Graph ---
    const unbound = buildTaskGraphFromIntent(paint, "그림판에 빨간 로켓 그려서 바탕화면에 저장해줘");
    assert.ok(unbound.steps.every((s) => s.bindingStatus === "unbound"));
    assert.ok(unbound.steps.every((s) => s.resourceId === ""));
    assert.ok(unbound.steps[0]?.capabilityNeed?.needs.includes("desktop_drawing"));
    const unboundValidation = validateCompositionPlan(unbound);
    assert.equal(unboundValidation.ok, false);
    assert.ok(unboundValidation.errors.some((e) => e.startsWith("unbound_resource")));

    // --- Capability miss honesty (no Paint Action in Hub) ---
    const miss = await runProductAgent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘", {
      actorId: "test",
      allowActionExecute: true,
    });
    assert.equal(miss.status, "failed");
    assert.equal(miss.spineEntered, true);
    assert.ok(miss.intentPlan?.needs.includes("desktop_drawing"));
    assert.ok(miss.capabilityNeed?.suggestedResource.intent === "desktop_drawing");
    assert.ok(!miss.message.includes("paint.draw_rocket"));
    assert.match(miss.message, /Runtime은 호출하지 않았습니다/);
    assert.ok(miss.phases.some((p) => p.id === "spine"));
    assert.ok(miss.phases.some((p) => p.id === "plan" && p.label === "Task Graph"));

    // --- Existing Hub Action path still works ---
    const excel = await runProductAgent("삼성전자 주가 엑셀로 만들어줘", {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(excel.spineEntered, true);
    assert.ok(excel.intentPlan);
    assert.ok(excel.phases.some((p) => p.id === "bind"));
    assert.ok(excel.composition?.planId);
    if (excel.status === "succeeded") {
      assert.ok(excel.executions.some((e) => e.verified));
      assert.equal(excel.replanCount ?? 0, 0);
    }

    // --- Bind Discovery → versions ---
    const hits = await discoverHubActions("삼성전자 주가 엑셀로 만들어줘");
    assert.ok(hits.length > 0);
    const bound = bindDiscoveryToTaskGraph(
      buildTaskGraphFromIntent(stock, "삼성전자 주가 엑셀로 만들어줘"),
      hits,
    );
    assert.ok(bound.steps.every((s) => s.bindingStatus === "bound"));
    assert.ok(bound.steps.every((s) => s.resourceId && s.resourceVersion));

    // --- Replan 1틱 after verify fail (exclude failed → alternative) ---
    await publishAction(miniManifest(FAIL_ID, "phase1 fail"));
    await publishAction(miniManifest(OK_ID, "phase1 ok"));
    registerActionHandler(FAIL_ID, async () => ({
      output: { accepted: false, message: "fail" },
      logs: [],
      checks: [],
    }));
    registerActionHandler(OK_ID, async () => ({
      output: { accepted: true, message: "ok" },
      logs: [],
      checks: [],
    }));
    await putResourceRelation({
      fromFileKey: FAIL_ID,
      toFileKey: OK_ID,
      kind: "alternative_to",
    });

    // Direct composition path (A3) still recovers
    const failHit = {
      action: miniManifest(FAIL_ID, "phase1 fail"),
      score: 100,
      reasons: ["test"],
    };
    let plan = annotatePlanWithIntent(
      await composeFromDiscovery({
        utterance: "phase1 verify recovery",
        actionHits: [failHit],
        discoverySource: "action_registry",
      }),
      parseIntent("phase1 verify recovery"),
    );
    const recovered = await executeCompositionPlan(plan, {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(recovered.blocked, false, recovered.message);
    assert.equal(recovered.evidence.stepResults[0]?.usedAlternative, OK_ID);

    console.log("test-agent-phase1-intent-loop: ok");
  } finally {
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
