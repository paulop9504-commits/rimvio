/**
 * Phase 2.2 — Windows Paint real path: UI Interact Adapter + Evidence + honesty.
 * Does not claim live mspaint unless RIMVIO_PAINT_UI_SMOKE=1 on win32.
 * No new Agent Runtime / no macOS / no Tauri.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import {
  installDesktopPaintDrawHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
} from "../lib/action-platform/hub-packages/desktop-paint-draw";
import {
  buildPaintBmp,
  resolvePaintMode,
  runWindowsPaint,
} from "../lib/action-platform/windows-paint";
import {
  interactDrawInPaint,
  verifyPaintBmpArtifact,
} from "../lib/action-platform/windows-ui-interact";
import { buildDesktopExecutionContract } from "../lib/action-platform/desktop-execution-contract";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p22-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;

  try {
    // 1. No new Runtime / no Tauri in Desktop
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /approveDesktopPaintOp|looksLikePaintDraw/);
    assert.match(mainCjs, /RIMVIO_ALLOW_REAL_DESKTOP/);
    assert.doesNotMatch(mainCjs, /new Agent Runtime|createAgentCore|tauri/i);
    assert.match(
      readFileSync(path.join(repoRoot, "lib/action-platform/windows-ui-interact.ts"), "utf8"),
      /interactDrawInPaint/,
    );

    await installDesktopPaintDrawHubPackage();

    // 2. Dry-run ≠ real completed
    const paintDry = await runProductAgent("그림판에 빨간 로켓 그려줘", {
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(paintDry.status, "succeeded");
    assert.equal(paintDry.executions[0]?.actionId, DESKTOP_PAINT_DRAW_ACTION_ID);
    assert.equal(paintDry.executions[0]?.output.dryRun, true);
    assert.equal(paintDry.executions[0]?.output.uiInteracted, false);
    assert.equal(paintDry.desktopContract?.executionMode, "dry-run");
    assert.equal(paintDry.desktopContract?.operationStatus, "simulated");
    assert.equal(paintDry.desktopContract?.completedForReal, false);

    // 3. Env gate: allowRealDesktop without RIMVIO_ALLOW_REAL_DESKTOP stays dry
    const gated = await runProductAgent("그림판에 파란 별 그려줘", {
      environment: "desktop",
      dryRun: false,
      allowRealDesktop: true,
    });
    assert.equal(gated.executions[0]?.output.dryRun, true);
    assert.equal(gated.desktopContract?.completedForReal, false);

    // 4. UI adapter — mock PowerShell success
    const workDir = path.join(root, "paint-ui");
    await mkdir(workDir, { recursive: true });
    const savePath = path.join(workDir, "evidence.bmp");
    const mockOk = await interactDrawInPaint(
      { subject: "rocket", color: "red", workDir, savePath },
      {
        runPowerShell: async () => ({
          ok: true,
          detail: "mock",
          stdout: "OK:drawn subject=1 color=1\n",
        }),
      },
    );
    assert.equal(mockOk.ok, true);
    assert.equal(mockOk.uiInteracted, true);

    const mockFail = await interactDrawInPaint(
      { subject: "car", color: "blue", workDir, savePath },
      {
        runPowerShell: async () => ({
          ok: false,
          detail: "FAIL:paint_window_not_found",
          stdout: "FAIL:paint_window_not_found\n",
        }),
      },
    );
    assert.equal(mockFail.ok, false);
    assert.equal(mockFail.uiInteracted, false, "no Paint window found: no strokes were attempted");

    const mockBlank = await interactDrawInPaint(
      { subject: "car", color: "blue", workDir, savePath },
      {
        runPowerShell: async () => ({
          ok: false,
          detail: "FAIL:canvas_still_blank",
          stdout: "FAIL:canvas_still_blank\n",
        }),
      },
    );
    assert.equal(mockBlank.ok, false);
    assert.equal(mockBlank.uiInteracted, true, "strokes were attempted but the canvas stayed blank");

    // 5. BMP Evidence verify
    const bmpPath = path.join(workDir, "rocket-red.bmp");
    await writeFile(bmpPath, buildPaintBmp("rocket", "red"));
    const verified = await verifyPaintBmpArtifact(bmpPath);
    assert.equal(verified.ok, true, verified.detail);
    assert.ok(verified.coloredPixels >= 30);

    // 6. Real path with mocked UI (no live mspaint) — accepted + uiInteracted
    process.env.RIMVIO_ALLOW_REAL_DESKTOP = "1";
    assert.equal(resolvePaintMode({ allowRealDesktop: true, dryRun: false }), "real");

    // Real-path unit tests mock spawn + PowerShell (no live mspaint window)
    if (process.platform === "win32") {
      const mockSpawn = async () => ({ ok: true, detail: "mock mspaint" });
      const realMock = await runWindowsPaint({
        subject: "rocket",
        color: "red",
        mode: "real",
        workDir: path.join(root, "paint-real"),
        spawnPaint: mockSpawn,
        uiDeps: {
          runPowerShell: async () => ({
            ok: true,
            detail: "mock strokes",
            stdout: "OK:drawn subject=1 color=1\n",
          }),
        },
      });
      assert.equal(realMock.accepted, true, realMock.message);
      assert.equal(realMock.dryRun, false);
      assert.equal(realMock.paintOpened, true);
      assert.equal(realMock.uiInteracted, true);
      assert.equal(realMock.format, "bmp");
      assert.ok(realMock.imagePath);
      const ev = await verifyPaintBmpArtifact(realMock.imagePath!);
      assert.equal(ev.ok, true, ev.detail);

      // UI fail → not accepted (honesty)
      const realFail = await runWindowsPaint({
        subject: "star",
        color: "green",
        mode: "real",
        workDir: path.join(root, "paint-fail"),
        spawnPaint: mockSpawn,
        uiDeps: {
          runPowerShell: async () => ({
            ok: false,
            detail: "window missing",
            stdout: "FAIL:paint_window_not_found\n",
          }),
        },
      });
      assert.equal(realFail.accepted, false);
      assert.equal(realFail.status, "ui_interact_failed");
      assert.notEqual(realFail.status, "drawn");
    } else {
      const nonWin = await runWindowsPaint({
        subject: "rocket",
        color: "red",
        mode: "real",
        workDir: path.join(root, "paint-nowin"),
      });
      assert.equal(nonWin.accepted, false);
      assert.equal(nonWin.status, "unsupported_platform");
    }

    // 7. Agent real with env — still uses live UI on win32 unless we can't mock through agent.
    //    Without mock, skip live smoke; verify contract never completedForReal for dry.
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    const contract = buildDesktopExecutionContract(paintDry, { dryRunRequested: true });
    assert.equal(contract.completedForReal, false);
    assert.notEqual(contract.operationStatus, "completed");

    // 8. Optional live smoke (operator only)
    if (process.env.RIMVIO_PAINT_UI_SMOKE === "1" && process.platform === "win32") {
      process.env.RIMVIO_ALLOW_REAL_DESKTOP = "1";
      const live = await runWindowsPaint({
        subject: "rocket",
        color: "red",
        mode: "real",
        workDir: path.join(root, "paint-smoke"),
      });
      assert.equal(live.accepted, true, live.message);
      assert.equal(live.uiInteracted, true);
      console.log("RIMVIO_PAINT_UI_SMOKE: live paint ok", live.imagePath);
    }

    console.log("test-agent-phase22-windows-paint-real: ok");
    console.log(
      JSON.stringify({
        dryRunNotReal: true,
        envGate: true,
        uiAdapterMock: true,
        bmpEvidence: true,
        uiFailNotAccepted: process.platform === "win32",
        paintApprovalIpc: true,
        noNewRuntime: true,
        liveSmoke: process.env.RIMVIO_PAINT_UI_SMOKE === "1",
      }),
    );
  } finally {
    clearActionHandlers();
    if (prevOs === undefined) delete process.env.RIMVIO_OS_PLATFORM;
    else process.env.RIMVIO_OS_PLATFORM = prevOs;
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
