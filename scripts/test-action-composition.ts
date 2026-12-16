/**
 * Phase 13 — composition LOGIC only: goal understanding, trust-aware ranking, DAG planning, replan
 * decisions and verification rules. Step "observations" here are SIMULATED inputs to those pure
 * functions — nothing is executed, so this is NOT an end-to-end proof.
 * Real execution (queue → worker → real runtime → evidence) is `test-studio-composition-async.ts`.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  decideReplan,
  observeCompositionStep,
  planComposition,
  understandGoal,
  verifyComposition,
  type CompositionCatalogEntry,
} from "../lib/action-platform/action-composition";
import {
  createGovernanceRecord,
  recordExecutionOutcome,
  runFullTrustPipeline,
  transitionGovernance,
} from "../lib/action-platform/action-trust";
import { validateActionManifest } from "../lib/action-platform/validate";
import { DESKTOP_PAINT_DRAW_ACTION_ID } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function manifest(id: string, name: string, caps: string[]) {
  const slugCaps = caps.map((cap) => cap.replace(/\./g, "_").toLowerCase());
  const raw = {
    id,
    name,
    version: "1.0.0",
    description: `${name} 샘플 fixture`,
    category: "composition",
    intent: "composition_demo",
    role: "create" as const,
    tags: ["fixture", ...slugCaps].filter((tag, index, all) => all.indexOf(tag) === index),
    inputSchema: { type: "object" as const, properties: { note: { type: "string" as const } }, required: [] as string[] },
    outputSchema: {
      type: "object" as const,
      properties: {
        fileName: { type: "string" as const },
        rowCount: { type: "number" as const },
        dataMode: { type: "string" as const },
      },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["fixture available"],
    steps: [
      { id: "table", type: "emit_table" as const, fixtureId: `${id.replace(/\./g, "_")}_fx`, title: name },
      { id: "file", type: "write_xlsx" as const, from: "table", filename: `${id}.xlsx` },
    ],
    effects: ["write fixture"],
    permissions: [{ id: "local-file", label: "read", scope: "workspace-artifact", risk: "low" as const }],
    runtimeRequirements: { adapter: "fixture" as const, network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] as const },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] as const },
    dependencies: [],
    metadata: {
      creatorId: "comp",
      dataMode: "fixture" as const,
      fixtureReason: "샘플",
      testInput: {},
      minRows: 1,
    },
  };
  const parsed = validateActionManifest(raw);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  return parsed.ok ? parsed.manifest : raw;
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-comp-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const u = understandGoal("프로젝트 파일을 읽고 검증해줘");
    assert.ok(u.requiredCapabilities.includes("workspace.file") || u.requiredCapabilities.includes("verify"));
    assert.equal(u.inventedForbidden, true);

    const fileManifest = manifest("workspace.file.read", "Read file", ["workspace.file", "file"]);
    const verifyManifest = manifest("workspace.verify.basic", "Verify output", ["verify"]);
    let fileGov = createGovernanceRecord({ manifest: fileManifest });
    fileGov.analytics = recordExecutionOutcome(fileGov.analytics, { mock: false, success: true, ran: true });
    fileGov.analytics = recordExecutionOutcome(fileGov.analytics, { mock: false, success: true, ran: true });
    fileGov.analytics = recordExecutionOutcome(fileGov.analytics, { mock: false, success: true, ran: true });
    fileGov = runFullTrustPipeline({
      manifest: fileManifest,
      record: fileGov,
      hasVerificationEvidence: true,
      harnessCompatible: true,
    });
    fileGov = transitionGovernance({ record: fileGov, next: "IN_REVIEW", reason: "r", actor: "a" });
    fileGov = transitionGovernance({ record: fileGov, next: "APPROVED", reason: "ok", actor: "a" });

    let verifyGov = createGovernanceRecord({ manifest: verifyManifest });
    verifyGov = runFullTrustPipeline({
      manifest: verifyManifest,
      record: verifyGov,
      hasVerificationEvidence: true,
      harnessCompatible: true,
    });
    verifyGov = transitionGovernance({ record: verifyGov, next: "IN_REVIEW", reason: "r", actor: "a" });
    verifyGov = transitionGovernance({ record: verifyGov, next: "APPROVED", reason: "ok", actor: "a" });

    let suspended = createGovernanceRecord({
      manifest: manifest("bad.suspended", "Suspended", ["workspace.file"]),
    });
    suspended = transitionGovernance({ record: suspended, next: "IN_REVIEW", reason: "r", actor: "a" });
    suspended = transitionGovernance({ record: suspended, next: "APPROVED", reason: "ok", actor: "a" });
    suspended = transitionGovernance({ record: suspended, next: "SUSPENDED", reason: "incident", actor: "a" });

    const catalog: CompositionCatalogEntry[] = [
      {
        actionId: fileManifest.id,
        version: "1.0.0",
        name: fileManifest.name,
        capabilities: ["workspace.file"],
        inputKeys: ["note"],
        outputKeys: ["ok", "path"],
        runtime: "code",
        harness: "studio_agent_harness",
        tags: ["file"],
        governance: fileGov,
      },
      {
        actionId: verifyManifest.id,
        version: "1.0.0",
        name: verifyManifest.name,
        capabilities: ["verify"],
        inputKeys: ["path"],
        outputKeys: ["ok"],
        runtime: "code",
        harness: "studio_agent_harness",
        tags: ["verify"],
        governance: verifyGov,
      },
      {
        actionId: suspended.actionId,
        version: "1.0.0",
        name: "Suspended",
        capabilities: ["workspace.file"],
        inputKeys: ["note"],
        outputKeys: ["ok"],
        runtime: "code",
        harness: "studio_agent_harness",
        governance: suspended,
      },
      {
        actionId: DESKTOP_PAINT_DRAW_ACTION_ID,
        version: "1.0.0",
        name: "Paint",
        capabilities: ["desktop.paint"],
        inputKeys: ["subject"],
        outputKeys: ["ok"],
        runtime: "windows-local",
        harness: "studio_agent_harness",
        tags: ["paint"],
        governance: null,
      },
    ];

    const run = planComposition({
      projectId: "p1",
      goal: "프로젝트 파일을 읽고 검증해줘 ok.txt",
      catalog,
    });
    assert.ok(run.plan);
    assert.ok((run.plan?.nodes.length ?? 0) >= 2, "multi-action plan");
    assert.ok(run.ranked.some((row) => row.actionId === suspended.actionId && row.excluded));
    assert.ok(run.ranked.some((row) => row.selectionReason.length > 0));

    // Execute observation for ≥2 steps with evidence (Phase 9-shaped results)
    const n1 = run.plan!.nodes[0];
    const n2 = run.plan!.nodes[1];
    observeCompositionStep(run, {
      nodeId: n1.id,
      actionId: n1.actionId,
      ok: true,
      mock: false,
      message: "read ok",
      evidenceRefs: ["ev_read"],
    });
    observeCompositionStep(run, {
      nodeId: n2.id,
      actionId: n2.actionId,
      ok: true,
      mock: false,
      message: "verify ok",
      evidenceRefs: ["ev_verify"],
    });
    // Dup side-effect prevention
    observeCompositionStep(run, {
      nodeId: n1.id,
      actionId: n1.actionId,
      ok: true,
      mock: false,
      message: "dup",
      evidenceRefs: ["ev_dup"],
    });
    assert.ok(run.replanLog.some((row) => row.decision === "STOP_AND_REPORT"));

    const verified = verifyComposition({ plan: run.plan!, stepResults: run.stepResults });
    assert.equal(
      verified.ok,
      true,
      `${verified.detail} nodes=${run.plan!.nodes.length} steps=${run.stepResults.length} ranked=${run.ranked
        .map((row) => `${row.actionId}:${row.excluded ? "X" : "Y"}`)
        .join(",")}`,
    );

    const replan = decideReplan({
      failedActionId: n2.actionId,
      completedNodeIds: [n1.id],
      hasFallback: false,
      needsApproval: false,
      sameError: false,
    });
    assert.equal(replan.decision, "REPLACE_ACTION");

    const same = decideReplan({
      failedActionId: n2.actionId,
      completedNodeIds: [],
      hasFallback: false,
      needsApproval: false,
      sameError: true,
    });
    assert.equal(same.decision, "STOP_AND_REPORT");

    // Paint path regression still wired
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    assert.match(
      readFileSync(path.join(repoRoot, "lib/action-platform/windows-ui-interact.ts"), "utf8"),
      /interactDrawInPaint/,
    );

    const paintPlan = planComposition({
      projectId: "p1",
      goal: "그림판에 로켓 그려줘",
      catalog,
    });
    assert.ok(paintPlan.ranked.some((row) => row.actionId === DESKTOP_PAINT_DRAW_ACTION_ID));

    console.log("action composition logic ok — Phase 13 plan/rank/replan/verify rules (simulated observations, not e2e)");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
