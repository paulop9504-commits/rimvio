/**
 * Phase 2.1 — Windows Desktop Agent execution reliability.
 * Does not claim live mspaint/shutdown without gates. No macOS Runtime work.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { discoverHubActions, parseIntent } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { executeAction } from "../lib/action-platform/runtime";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";
import {
  installDesktopPaintDrawHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
} from "../lib/action-platform/hub-packages/desktop-paint-draw";
import {
  installFileWriteHubPackage,
  FILE_WRITE_ACTION_ID,
} from "../lib/action-platform/hub-packages/file-write";
import { buildDesktopExecutionContract } from "../lib/action-platform/desktop-execution-contract";
import { actionSupportsHostPlatform } from "../lib/action-platform/os-local";
import { artifactPath } from "../lib/action-platform/runtime";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p21-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;
  process.env.RIMVIO_OS_PLATFORM = "windows";

  try {
    // 1. Desktop → runProductAgent ingress present
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /\/api\/platform\/agent\/run/);
    assert.match(mainCjs, /product-agent/);
    assert.match(mainCjs, /approveDangerousDesktopOp|confirmDestructive/);
    assert.match(mainCjs, /operationStatus/);
    assert.doesNotMatch(mainCjs, /new Agent Runtime|createAgentCore/i);

    await installDesktopPaintDrawHubPackage();
    await installFileWriteHubPackage();

    // 2. Windows platform filter
    const shutdown = BUILTIN_ACTIONS.find((a) => a.id === "system.shutdown")!;
    assert.equal(actionSupportsHostPlatform(shutdown, "windows"), true);
    assert.equal(actionSupportsHostPlatform(shutdown, "macos"), false);
    const winHits = await discoverHubActions("컴퓨터 꺼.", 8);
    assert.ok(winHits.some((h) => h.action.id === "system.shutdown"));

    // 3. Wrong Paint selection prevented
    const mars = await runProductAgent("화성 탐사 로켓을 그려줘", { dryRun: true, environment: "desktop" });
    assert.equal(mars.status, "failed");
    assert.equal(mars.executions.length, 0);
    assert.notEqual(mars.desktopContract?.operationStatus, "completed");

    const rocketReport = await runProductAgent("로켓에 대한 보고서를 작성해줘", { dryRun: true });
    assert.notEqual(rocketReport.executions[0]?.actionId, DESKTOP_PAINT_DRAW_ACTION_ID);

    // 4. Unrelated composition prevented (excel analyze alone)
    const excelOnly = await runProductAgent("엑셀 파일 분석해줘");
    assert.equal(
      excelOnly.plan.some((p) => p.actionId === "commerce.price-compare" || p.actionId === "research.sector-brief"),
      false,
    );

    // 5. Dry-run / real distinction
    const paintDry = await runProductAgent("그림판에 빨간 로켓 그려줘", {
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(paintDry.status, "succeeded");
    assert.equal(paintDry.desktopContract?.executionMode, "dry-run");
    assert.equal(paintDry.desktopContract?.operationStatus, "simulated");
    assert.equal(paintDry.desktopContract?.completedForReal, false);
    assert.equal(paintDry.desktopContract?.platform, "windows");

    // 6. File real write + evidence (workspace sandbox — not arbitrary disk)
    const { getExecutableAction } = await import("../lib/action-platform/registry");
    const fileManifest = await getExecutableAction(FILE_WRITE_ACTION_ID);
    assert.ok(fileManifest);
    const fileExe = await executeAction(
      fileManifest!,
      { content: "phase21-evidence" },
      { actorId: "test" },
    );
    assert.equal(fileExe.verified, true, fileExe.failureReason ?? "file verify");
    assert.ok(fileExe.evidenceId);
    assert.equal(fileExe.output.accepted, true);
    assert.ok(Number(fileExe.output.bytes) > 0);

    // 7. Shutdown without confirm blocked
    const shutBlock = await runProductAgent("내 PC를 종료해줘");
    assert.equal(shutBlock.status, "failed");
    assert.ok(
      shutBlock.desktopContract?.operationStatus === "blocked" ||
        shutBlock.phases.some((p) => p.id === "permission" && p.status === "failed"),
    );
    const shutDry = await runProductAgent("내 PC를 종료해줘", {
      confirmDestructive: true,
      dryRun: true,
    });
    assert.equal(shutDry.status, "succeeded");
    assert.equal(shutDry.desktopContract?.executionMode, "dry-run");
    assert.equal(shutDry.desktopContract?.operationStatus, "simulated");
    assert.equal(shutDry.desktopContract?.completedForReal, false);

    // 8. Verification failure must not report completed
    const once = structuredClone(BUILTIN_ACTIONS.find((a) => a.id === "research.sector-brief")!);
    once.recovery.maxAttempts = 1;
    const failed = await executeAction(once, { sector: "반도체" }, { injectFailureOnce: true, recordUsage: false });
    assert.equal(failed.verified, false);
    const fakeRun = await runProductAgent("오늘 일정만 정리해줘");
    const contractMiss = buildDesktopExecutionContract(fakeRun);
    assert.notEqual(contractMiss.operationStatus, "completed");
    assert.equal(contractMiss.completedForReal, false);

    // 9. Capability miss accuracy
    assert.equal(parseIntent("화성 탐사 로켓을 그려줘").needs.includes("desktop_drawing"), false);
    assert.ok(fakeRun.capabilityNeed || fakeRun.status === "failed");

    // 10. Windows runtime regression — fixture excel
    const sector = await runProductAgent(
      "이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.",
    );
    assert.equal(sector.status, "succeeded");
    assert.equal(sector.desktopContract?.executionMode, "fixture");
    assert.equal(sector.desktopContract?.operationStatus, "simulated");
    assert.ok(sector.artifacts[0]);
    const xlsx = await readFile(artifactPath(sector.executions[0]!.id));
    assert.equal(xlsx.readUInt32LE(0), 0x04034b50);

    // 11. Electron IPC security markers
    const preload = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/preload.cjs"), "utf8");
    assert.match(preload, /contextBridge/);
    assert.doesNotMatch(preload, /nodeIntegration:\s*true/);
    const gateway = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/permission-gateway.cjs"), "utf8");
    assert.match(gateway, /allowlisted|resolveSafePath/);

    // 12. Contract: dry never completedForReal
    const honestyPaint = buildDesktopExecutionContract(paintDry, { dryRunRequested: true });
    assert.equal(honestyPaint.completedForReal, false);

    console.log("test-agent-phase21-windows-reliability: ok");
    console.log(
      JSON.stringify({
        ingress: true,
        platformFilter: true,
        overmatchBlocked: true,
        dryRunSimulated: true,
        shutdownBlockedWithoutConfirm: true,
        fixtureNotRealCompleted: true,
        ipcSecurityMarkers: true,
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
