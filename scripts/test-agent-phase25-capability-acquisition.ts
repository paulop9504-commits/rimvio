/**
 * Phase 2.5 — Capability Gap Resolution & Action Acquisition.
 * No new Agent Runtime. Trust ≠ Hub publish alone.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { parseIntent, discoverHubActions } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import {
  installCapabilityResolveHubPackage,
  CAPABILITY_RESOLVE_ACTION_ID,
} from "../lib/action-platform/hub-packages/capability-resolve";
import { detectCapabilityGap } from "../lib/action-platform/capability-acquisition/gap";
import { resolveCapabilityAcquisition } from "../lib/action-platform/capability-acquisition/resolve";
import { canExecuteByTrust } from "../lib/action-platform/capability-acquisition/trust-store";
import { getExecutableAction } from "../lib/action-platform/registry";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p25-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;
  process.env.RIMVIO_OS_PLATFORM = "windows";

  try {
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /approveCapabilityAcquireOp|looksLikeCapabilityAcquire/);
    assert.doesNotMatch(mainCjs, /new Agent Runtime|createAgentCore|tauri/i);

    await installCapabilityResolveHubPackage();

    // Intent
    const intent = parseIntent("이 프로그램에서 PDF 파일 여러 개를 합쳐줘");
    assert.ok(intent.needs.includes("pdf_merge"), JSON.stringify(intent.needs));

    const hits = await discoverHubActions("PDF 파일 여러 개 합쳐줘", 8);
    assert.ok(hits.some((h) => h.action.id === CAPABILITY_RESOLVE_ACTION_ID));

    // Gap without domain Action → action_missing (meta Action excluded in resolve)
    const gapEmpty = detectCapabilityGap("PDF 여러 개 합쳐줘", []);
    assert.equal(gapEmpty.status, "action_missing");
    assert.equal(gapEmpty.category, "pdf_merge");

    // Dry-run resolve
    const dry = await resolveCapabilityAcquisition("PDF 파일 여러 개를 합쳐줘", {
      dryRun: true,
    });
    assert.equal(dry.status, "dry_run");
    assert.equal(dry.strategyUsed, "action_creation");
    assert.equal(dry.userTaskCompleted, false);
    assert.equal(dry.acquisition, null);

    // Agent dry path
    const agentDry = await runProductAgent("PDF 파일 여러 개를 합쳐줘", {
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(agentDry.status, "succeeded", agentDry.message);
    assert.equal(agentDry.executions[0]?.actionId, CAPABILITY_RESOLVE_ACTION_ID);
    assert.equal(agentDry.executions[0]?.output.userTaskCompleted, false);
    assert.equal(agentDry.desktopContract?.completedForReal, false);

    // Create + validate + publish
    const created = await resolveCapabilityAcquisition("PDF 파일 여러 개를 합쳐줘", {
      dryRun: false,
      approveActionCreate: true,
      approvePublish: true,
      allowUntrustedSandbox: true,
    });
    assert.equal(created.accepted, true, created.message);
    assert.ok(created.acquisition?.actionId.startsWith("generated.pdf-merge."));
    assert.equal(created.acquisition?.published, true);
    assert.equal(created.acquisition?.priorVerificationInherited, false);
    assert.ok(
      created.acquisition?.trustLevel === "verified" || created.acquisition?.trustLevel === "tested",
    );
    assert.equal(created.userTaskCompleted, false);

    const published = await getExecutableAction(created.acquisition!.actionId);
    assert.ok(published, "published action should be executable");

    // Trust policy
    const blocked = canExecuteByTrust("draft", {});
    assert.equal(blocked.ok, false);
    const sandbox = canExecuteByTrust("tested", { allowUntrusted: true });
    assert.equal(sandbox.ok, true);
    assert.equal(sandbox.mode, "sandbox");

    // verification_missing
    const fakeHit = {
      action: {
        id: "bad.verify",
        name: "bad",
        version: "1",
        description: "x",
        category: "data",
        intent: "pdf_merge",
        role: "create" as const,
        tags: ["pdf"],
        inputSchema: { type: "object" as const, properties: {}, required: [] },
        outputSchema: { type: "object" as const, properties: {}, required: [] },
        preconditions: [],
        steps: [{ id: "x", type: "invoke_registered" as const }],
        effects: [],
        permissions: [],
        runtimeRequirements: { adapter: "fixture" as const, network: false },
        verification: { rules: [] as [] },
        recovery: { strategy: "retry_same_action" as const, maxAttempts: 1 },
        evidence: { required: [] as [] },
        dependencies: [],
        metadata: {
          creatorId: "t",
          dataMode: "fixture" as const,
          testInput: {},
          minRows: 0,
        },
      },
      score: 20,
      reasons: ["need:pdf_merge", "capability:pdf"],
    };
    // @ts-expect-error minimal hit for gap test
    const vmiss = detectCapabilityGap("PDF 합쳐", [fakeHit]);
    assert.equal(vmiss.status, "verification_missing");

    // Software strategy
    const sw = await resolveCapabilityAcquisition(
      "영상 편집 프로그램이 없어서 설치해줘",
      { dryRun: true },
    );
    assert.ok(
      sw.strategyUsed === "software_acquisition" || sw.gap.status === "software_missing",
    );

    console.log("test-agent-phase25-capability-acquisition: ok");
    console.log(
      JSON.stringify({
        gapPdfMerge: true,
        dryRunResolve: true,
        actionCreatePublish: true,
        trustNotAutoTrusted: true,
        userTaskNotCompleted: true,
        ipcMarkers: true,
        acquisitionId: created.acquisition?.actionId,
      }),
    );
  } finally {
    clearActionHandlers();
    if (prevOs === undefined) delete process.env.RIMVIO_OS_PLATFORM;
    else process.env.RIMVIO_OS_PLATFORM = prevOs;
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
