/**
 * Phase 2 Cross-Platform — platforms filter · macos-local · IPC sandbox helpers.
 * Live macOS host ops are skipped unless process.platform === "darwin".
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { executeAction } from "../lib/action-platform/runtime";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { publishAction, listExecutableActions } from "../lib/action-platform/registry";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { validateActionManifest } from "../lib/action-platform/validate";
import { guidelineIssues } from "../lib/action-platform/guideline";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";
import {
  installDesktopPaintDrawHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
} from "../lib/action-platform/hub-packages/desktop-paint-draw";
import {
  installMacosLocalProbeHubPackage,
  buildMacosLocalProbeManifest,
  MACOS_LOCAL_PROBE_ACTION_ID,
} from "../lib/action-platform/hub-packages/macos-local-probe";
import {
  actionSupportsHostPlatform,
  assertActionPlatformCompatible,
  resolveHostPlatform,
  resolveSafePath,
  getMacosLocalAdapter,
  resetMacosLocalAdapterForTests,
  createMacosLocalAdapter,
} from "../lib/action-platform/os-local";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-xplat-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;

  try {
    // --- Manifest validate macos-local + platforms ---
    const macManifest = buildMacosLocalProbeManifest();
    assert.equal(validateActionManifest(macManifest).ok, true);
    assert.equal(guidelineIssues(macManifest).length, 0);
    assert.deepEqual(macManifest.platforms, ["macos"]);

    // --- Path sandbox ---
    const denied = resolveSafePath("C:\\Windows\\System32\\drivers");
    assert.equal(denied.ok, false);
    const tmpRoot = path.join(os.tmpdir(), "rimvio-os-local");
    await mkdir(tmpRoot, { recursive: true });
    const okPath = resolveSafePath(path.join(tmpRoot, "note.txt"));
    assert.equal(okPath.ok, true);

    // --- Host override: macos filters windows-only Actions ---
    process.env.RIMVIO_OS_PLATFORM = "macos";
    resetMacosLocalAdapterForTests();
    assert.equal(resolveHostPlatform(), "macos");

    await installDesktopPaintDrawHubPackage();
    await installMacosLocalProbeHubPackage();

    const shutdown = BUILTIN_ACTIONS.find((a) => a.id === "system.shutdown")!;
    assert.equal(actionSupportsHostPlatform(shutdown, "macos"), false);
    assert.equal(actionSupportsHostPlatform(shutdown, "windows"), true);
    assert.equal(assertActionPlatformCompatible(shutdown, "macos").ok, false);

    const paintHits = await discoverHubActions("그림판에 빨간 로켓 그려줘", 8);
    assert.equal(
      paintHits.some((h) => h.action.id === DESKTOP_PAINT_DRAW_ACTION_ID),
      false,
      "windows paint must not discover on macos host override",
    );

    const macHits = await discoverHubActions("macos local runtime status", 8);
    assert.ok(
      macHits.some((h) => h.action.id === MACOS_LOCAL_PROBE_ACTION_ID),
      "macos-local probe should discover on macos override",
    );

    const paintPublished = await listExecutableActions();
    const paint = paintPublished.find((a) => a.id === DESKTOP_PAINT_DRAW_ACTION_ID)!;
    const paintBlocked = await executeAction(
      paint,
      { subject: "rocket", color: "red" },
      { dryRun: true, actorId: "test" },
    );
    assert.equal(paintBlocked.verified, false);
    assert.match(String(paintBlocked.failureReason), /platforms|macOS|전용/i);

    // Agent Mac paint utterance must not succeed via windows paint
    const macPaintAgent = await runProductAgent("Mac에서 그림판에 로켓을 그려줘.", {
      actorId: "test",
      environment: "desktop",
      includeLocalHub: true,
      dryRun: true,
    });
    assert.notEqual(
      macPaintAgent.executions[0]?.actionId,
      DESKTOP_PAINT_DRAW_ACTION_ID,
      "must not bind windows paint on macos override",
    );

    // macos-local status (dry / host mismatch on Windows machine)
    const adapter = getMacosLocalAdapter();
    const status = adapter.status();
    assert.equal(status.adapter, "macos-local");
    assert.equal(status.accepted, true);
    if (process.platform !== "darwin") {
      assert.equal(status.status, "host_mismatch");
      const dry = await adapter.run({ op: "list_dir", path: tmpRoot }, { dryRun: true });
      assert.equal(dry.accepted, true);
      assert.equal(dry.status, "dry_run");
      const realBlocked = await adapter.run({ op: "list_dir", path: tmpRoot }, { dryRun: false });
      assert.equal(realBlocked.accepted, false);
      assert.equal(realBlocked.status, "unsupported_platform");
    } else {
      assert.equal(status.status, "ready");
      const listed = await adapter.run({ op: "list_dir", path: tmpRoot }, { dryRun: false });
      assert.equal(listed.accepted, true);
    }

    // Probe action dry-run via agent on macos override
    const probeRun = await runProductAgent("macos local runtime status 확인해줘", {
      actorId: "test",
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(probeRun.status, "succeeded", probeRun.message);
    assert.equal(probeRun.executions[0]?.actionId, MACOS_LOCAL_PROBE_ACTION_ID);
    assert.equal(probeRun.executions[0]?.output.dryRun, true);

    // --- Windows host override: existing Actions still work ---
    process.env.RIMVIO_OS_PLATFORM = "windows";
    resetMacosLocalAdapterForTests();
    assert.equal(resolveHostPlatform(), "windows");

    const winPaintHits = await discoverHubActions("그림판에 빨간 로켓 그려줘", 8);
    assert.ok(winPaintHits.some((h) => h.action.id === DESKTOP_PAINT_DRAW_ACTION_ID));

    const macHidden = await discoverHubActions("macos local runtime status", 8);
    assert.equal(
      macHidden.some((h) => h.action.id === MACOS_LOCAL_PROBE_ACTION_ID),
      false,
      "macos-local must not discover on windows",
    );

    const shutdownDry = await runProductAgent("컴퓨터 꺼.", {
      confirmDestructive: true,
      dryRun: true,
    });
    assert.equal(shutdownDry.status, "succeeded", shutdownDry.message);
    assert.equal(shutdownDry.plan[0]?.actionId, "system.shutdown");

    const paintDry = await runProductAgent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘", {
      dryRun: true,
      environment: "desktop",
    });
    assert.equal(paintDry.status, "succeeded", paintDry.message);
    assert.equal(paintDry.executions[0]?.output.dryRun, true);

    // IPC gateway sandbox (node require — no Electron)
    const gateway = require("../apps/pc-desktop/src/permission-gateway.cjs") as {
      resolveSafePath: (t: string) => { ok: boolean; reason?: string };
    };
    assert.equal(gateway.resolveSafePath("/etc/passwd").ok, false);

    // createMacosLocalAdapter smoke
    const created = createMacosLocalAdapter();
    assert.equal(created.id, "macos-local");

    console.log("test-agent-phase2-cross-platform: ok");
    console.log(
      JSON.stringify({
        hostProcess: process.platform,
        liveMacosOps: process.platform === "darwin",
        windowsActionsPreserved: true,
        macosAdapterRegistered: true,
        platformsFilter: true,
      }),
    );
  } finally {
    clearActionHandlers();
    resetMacosLocalAdapterForTests();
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
