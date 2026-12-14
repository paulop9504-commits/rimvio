/**
 * A2 capability-miss Evidence · A3 alternative_to re-dispatch · B spine ingress.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCapabilityNeedHint } from "../lib/action-platform/capability-miss";
import { runProductAgent } from "../lib/action-platform/agent";
import { publishAction } from "../lib/action-platform/registry";
import {
  clearActionHandlers,
  registerActionHandler,
} from "../lib/action-platform/runtime-handlers";
import { readEvidence, recordCapabilityMiss } from "../lib/action-platform/runtime";
import type { ActionManifest } from "../lib/action-platform/types";
import { SPINE_LEGACY_INGRESS } from "../lib/workstream/agent-spine-law";
import { putResourceRelation } from "../lib/resource-composition/alternatives";
import { executeCompositionPlan } from "../lib/resource-composition/execute";
import type { CompositionPlan } from "../lib/resource-composition/types";

const FAIL_ID = "test.verify-fail";
const OK_ID = "test.verify-ok";

function miniManifest(id: string, name: string): ActionManifest {
  return {
    id,
    name,
    version: "1.0.0",
    description: `${name} — A2/A3 test fixture`,
    category: "utility",
    intent: "test_verify_recovery",
    tags: ["utility", "test", "fixture"],
    role: "verify",
    inputSchema: {
      type: "object",
      required: [],
      properties: {},
    },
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
      creatorId: "a2-a3-test",
      dataMode: "fixture",
      fixtureReason: "deterministic verify recovery fixture",
      testInput: {},
      minRows: 0,
    },
  };
}

function planFor(resourceId: string): CompositionPlan {
  return {
    planId: "plan_a3",
    utterance: "verify recovery fixture",
    discoverySource: "files",
    notes: [],
    schemaWarnings: [],
    steps: [
      {
        stepId: "s1",
        resourceId,
        resourceType: "action",
        title: "primary",
        consumeMode: "invoke",
        dependsOn: [],
        inputMapping: [],
        outputKeys: ["accepted"],
        runtime: "fixture",
        permission: { requiresConfirmation: false, destructive: false, risk: null },
        verification: ["output_schema", "runtime_accepted"],
        recovery: { allowRetry: false, alternativeResourceIds: [] },
        parallelGroup: 0,
        reason: "a3",
      },
    ],
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-a2-a3-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  clearActionHandlers();

  try {
    assert.ok(
      (SPINE_LEGACY_INGRESS as readonly string[]).includes("action-platform"),
      "B: action-platform must be SPINE_LEGACY_INGRESS",
    );

    // --- A2: structured capability miss ---
    const hint = buildCapabilityNeedHint("화성 식민지 로켓을 그려줘");
    assert.ok(hint.suggestedResource.intent);
    assert.ok(hint.suggestedResource.requiredOutputs.length > 0);
    assert.match(hint.messageKo, /Runtime은 호출하지 않았습니다/);

    const missId = await recordCapabilityMiss({
      utterance: "화성 식민지 로켓을 그려줘",
      actionId: null,
      actionVersion: null,
      deployment: "missing",
      reason: hint.messageKo,
      capabilityNeed: {
        goal: hint.goal,
        tasks: hint.tasks,
        needs: hint.needs,
        preferredRoles: hint.preferredRoles,
        suggestedResource: hint.suggestedResource,
      },
    });
    const missEv = await readEvidence(missId);
    assert.ok(missEv);
    assert.equal(missEv!.outcome, "failed");
    assert.ok(missEv!.output.capabilityNeed);
    assert.ok(missEv!.checks.some((c) => c.rule === "capability_schema_hint"));

    const agentMiss = await runProductAgent("화성 식민지 로켓을 그려줘", {
      actorId: "test",
      allowActionExecute: true,
    });
    assert.equal(agentMiss.status, "failed");
    assert.equal(agentMiss.spineEntered, true);
    assert.ok(agentMiss.spineContextEventId?.startsWith("hub-agent:"));
    assert.ok(agentMiss.capabilityNeed?.suggestedResource.intent);
    assert.ok(agentMiss.phases.some((p) => p.id === "spine" && p.status === "done"));
    assert.match(agentMiss.message, /등록 제안 intent=/);

    // --- A3: verify fail → alternative_to once ---
    await publishAction(miniManifest(FAIL_ID, "verify fail"));
    await publishAction(miniManifest(OK_ID, "verify ok"));
    registerActionHandler(FAIL_ID, async () => ({
      output: { accepted: false, message: "primary fail" },
      logs: ["fail"],
      checks: [],
    }));
    registerActionHandler(OK_ID, async () => ({
      output: { accepted: true, message: "alt ok" },
      logs: ["ok"],
      checks: [],
    }));

    const withoutAlt = await executeCompositionPlan(planFor(FAIL_ID), {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(withoutAlt.blocked, true);
    assert.equal(withoutAlt.evidence.stepResults[0]?.usedAlternative, null);

    await putResourceRelation({
      fromFileKey: FAIL_ID,
      toFileKey: OK_ID,
      kind: "alternative_to",
    });

    const withAlt = await executeCompositionPlan(planFor(FAIL_ID), {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(withAlt.blocked, false, withAlt.message);
    assert.equal(withAlt.evidence.stepResults[0]?.usedAlternative, OK_ID);
    assert.equal(withAlt.executions[0]?.actionId, OK_ID);
    assert.equal(withAlt.executions[0]?.verified, true);

    // Happy path still enters spine
    const stock = await runProductAgent("삼성전자 주가 엑셀로 만들어줘", {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(stock.spineEntered, true);
    assert.ok(stock.phases.some((p) => p.id === "spine"));

    console.log("test-agent-hub-a2-a3-spine: ok");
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
