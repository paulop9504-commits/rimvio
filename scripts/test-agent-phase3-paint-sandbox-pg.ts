/**
 * Phase 3 — real Paint gates · code sandbox · PG list/get (file fallback when INACTIVE).
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCodeSandbox, assertSandboxSource } from "../lib/action-platform/code-sandbox";
import {
  resolvePaintMode,
  runWindowsPaint,
  buildPaintBmp,
  normalizePaintColor,
  normalizePaintSubject,
} from "../lib/action-platform/windows-paint";
import {
  installDesktopPaintDrawHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
} from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { installCodeSandboxHubPackage, CODE_SANDBOX_ACTION_ID } from "../lib/action-platform/hub-packages/code-sandbox";
import { runProductAgent } from "../lib/action-platform/agent";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { DB_ACTION_REGISTRY, listPublishedActions } from "../lib/action-platform/registry";
import { hubPostgresAvailable } from "../lib/hub-resource-db/sync";
import {
  listActionManifestsFromPostgres,
  getActionManifestFromPostgres,
  postgresActionRegistryReadable,
} from "../lib/hub-resource-db/action-registry-pg";
import { executeAction } from "../lib/action-platform/runtime";
import { getExecutableAction } from "../lib/action-platform/registry";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-phase3-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  clearActionHandlers();

  try {
    // --- Code sandbox ---
    assert.equal(assertSandboxSource("result = 1").ok, true);
    assert.equal(assertSandboxSource("require('fs')").ok, false);
    assert.equal(assertSandboxSource("process.exit(1)").ok, false);
    const ok = runCodeSandbox("result = { n: args.x + 3 }", { args: { x: 7 } });
    assert.equal(ok.accepted, true);
    assert.deepEqual(ok.result, { n: 10 });
    const bad = runCodeSandbox("require('child_process')");
    assert.equal(bad.accepted, false);

    await installCodeSandboxHubPackage();
    const hitsCode = await discoverHubActions("자바스크립트 샌드박스에서 계산해줘");
    assert.ok(hitsCode.some((h) => h.action.id === CODE_SANDBOX_ACTION_ID));
    const codeAction = await getExecutableAction(CODE_SANDBOX_ACTION_ID);
    assert.ok(codeAction);
    const codeRun = await executeAction(
      codeAction!,
      { code: "result = { ok: true, v: 1 + 1 }" },
      { actorId: "test", recordUsage: false },
    );
    assert.equal(codeRun.verified, true, codeRun.failureReason ?? "");
    assert.equal((codeRun.output.result as { v?: number })?.v, 2);

    // --- Paint dry-run vs real gate ---
    assert.equal(normalizePaintSubject("로켓"), "rocket");
    assert.equal(normalizePaintColor("빨간"), "red");
    assert.ok(buildPaintBmp("rocket", "red").length > 100);
    assert.equal(resolvePaintMode({ dryRun: true }), "dry_run");
    assert.equal(resolvePaintMode({ allowRealDesktop: true, dryRun: false }), "dry_run"); // env off
    process.env.RIMVIO_ALLOW_REAL_DESKTOP = "1";
    assert.equal(resolvePaintMode({ allowRealDesktop: true, dryRun: false }), "real");
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;

    const dry = await runWindowsPaint({
      subject: "rocket",
      color: "red",
      mode: "dry_run",
      workDir: path.join(root, "paint-work"),
    });
    assert.equal(dry.accepted, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.paintOpened, false);

    await installDesktopPaintDrawHubPackage();
    const paintAgent = await runProductAgent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘", {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(paintAgent.status, "succeeded", paintAgent.message);
    assert.equal(paintAgent.executions[0]?.output.dryRun, true);
    assert.equal(paintAgent.executions[0]?.actionId, DESKTOP_PAINT_DRAW_ACTION_ID);

    // Real gate without env stays dry even if allowRealDesktop option set
    const gated = await runProductAgent("그림판에 파란 별 그려줘", {
      actorId: "test",
      allowActionExecute: true,
      dryRun: false,
      allowRealDesktop: true,
    });
    assert.equal(gated.status, "succeeded", gated.message);
    assert.equal(gated.executions[0]?.output.dryRun, true, "env gate must block real paint");

    // --- PG list/get: unavailable → null / file SSOT ---
    assert.equal(hubPostgresAvailable(), false);
    assert.equal(postgresActionRegistryReadable(), false);
    assert.equal(await listActionManifestsFromPostgres(), null);
    assert.equal(await getActionManifestFromPostgres(DESKTOP_PAINT_DRAW_ACTION_ID), null);
    const published = await listPublishedActions();
    assert.ok(published.some((a) => a.id === DESKTOP_PAINT_DRAW_ACTION_ID));
    assert.ok(published.some((a) => a.id === CODE_SANDBOX_ACTION_ID));
    assert.equal(DB_ACTION_REGISTRY.dualWrite, true);
    assert.equal(DB_ACTION_REGISTRY.implemented, false);

    console.log("test-agent-phase3-paint-sandbox-pg: ok (PG live skipped — project INACTIVE)");
  } finally {
    clearActionHandlers();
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
