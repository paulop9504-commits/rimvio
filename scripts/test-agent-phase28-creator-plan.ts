/**
 * Phase 2.8 — creator drawing plans.
 * Live Paint is not started here. Color checks use an in-memory BMP.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildPaintActionPackage, packageFileRejected, validateActionPackage } from "../lib/action-platform/action-package";
import { runProductAgent } from "../lib/action-platform/agent";
import {
  buildSpaceshipPlan,
  rasterizePlanToBmp,
  validateStrokeWire,
} from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { validateReleaseBundle } from "../lib/action-platform/release-package";
import { matchUtteranceToExecutor } from "../lib/action-platform/trusted-executor-registry";
import { normalizePaintSubject } from "../lib/action-platform/windows-paint";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";

const UTTERANCE =
  "Windows 그림판을 열고 우주선을 그려줘. 본체는 파란색, 날개는 빨간색, 창문은 노란색으로 그리고 BMP로 저장해.";

async function main(): Promise<void> {
  assert.equal(normalizePaintSubject("로켓"), "rocket");
  assert.equal(normalizePaintSubject("자동차"), "car");
  assert.equal(normalizePaintSubject("별"), "star");
  assert.equal(normalizePaintSubject("spaceship"), "spaceship");
  assert.equal(normalizePaintSubject("우주선"), "spaceship");
  assert.equal(normalizePaintSubject("dragon"), null);
  assert.equal(normalizePaintSubject("드래곤"), null);
  assert.equal(normalizePaintSubject(""), null);
  assert.equal(normalizePaintSubject(undefined), null);

  const plan = buildSpaceshipPlan(UTTERANCE);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.plan.subject, "spaceship");
  assert.equal(plan.plan.source, "creator");
  assert.equal(plan.plan.expectedAppearance.body, "blue");
  assert.equal(plan.plan.expectedAppearance.wings, "red");
  assert.equal(plan.plan.expectedAppearance.windows, "yellow");
  assert.equal(validateStrokeWire(plan.plan.strokes).ok, true);
  assert.equal(validateStrokeWire("1:-0.100,0.100,0.200,0.100").ok, false);
  assert.equal(validateStrokeWire("1:1.100,0.100,0.200,0.100").ok, false);
  assert.equal(validateStrokeWire("1:NaN,0.100,0.200,0.100").ok, false);
  assert.equal(validateStrokeWire("1:Infinity,0.100,0.200,0.100").ok, false);
  assert.equal(validateStrokeWire("").ok, false);
  assert.equal(validateStrokeWire("9:0.100,0.100,0.200,0.100").ok, false);

  const pkg = buildPaintActionPackage("spaceship", "red", UTTERANCE);
  assert.equal(validateActionPackage(pkg).ok, true, validateActionPackage(pkg).ok ? "" : validateActionPackage(pkg).errors.join("; "));
  assert.equal(pkg.handler.interpreter, "windows_pointer_v1");
  assert.equal(pkg.manifest.id, "desktop.paint.draw_spaceship");
  assert.equal(packageFileRejected("handler.ts", "export {}"), "executable file rejected: handler.ts");
  assert.equal(packageFileRejected("run.ps1", "Write-Output 1"), "executable file rejected: run.ps1");
  assert.equal(packageFileRejected("run.cmd", "dir"), "executable file rejected: run.cmd");
  assert.equal(packageFileRejected("a.exe", "x"), "executable file rejected: a.exe");
  assert.equal(packageFileRejected("a.dll", "x"), "executable file rejected: a.dll");

  const bmp = rasterizePlanToBmp(plan.plan);
  const colors = verifyPaintRegionColors(
    bmp,
    plan.plan.regions.filter((region) => region.id !== "engines"),
  );
  assert.equal(colors.passed, true, JSON.stringify(colors));
  assert.ok((colors.counts.blue ?? 0) > 0);
  assert.ok((colors.counts.red ?? 0) > 0);
  assert.ok((colors.counts.yellow ?? 0) > 0);

  const missingYellow = Buffer.from(bmp);
  const faded = verifyPaintRegionColors(missingYellow, [
    { id: "windows", color: "blue", box: plan.plan.regions.find((region) => region.id === "windows")!.box },
  ]);
  assert.equal(faded.regions.windows, "failed");
  assert.equal(faded.passed, false);

  const spoken = buildSpaceshipPlan("그림판에 빨간 몸통 파란 날개 우주선 그려줘");
  assert.equal(spoken.ok, true);
  if (spoken.ok) {
    assert.equal(spoken.plan.expectedAppearance.body, "red");
    assert.equal(spoken.plan.expectedAppearance.wings, "blue");
  }
  assert.equal(buildSpaceshipPlan("그림판에 우주선. 본체는 초록색").ok, false);
  assert.equal(matchUtteranceToExecutor("그림판에 드래곤을 그려줘").unsupportedSubject, "dragon");
  assert.equal(matchUtteranceToExecutor(UTTERANCE).subject, "spaceship");

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p28-"));
  const prev = process.env.ACTION_PLATFORM_ROOT;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  delete process.env.RIMVIO_PAINT_UI_SMOKE;
  try {
    await installDesktopPaintDrawHubPackage();
    const rocket = await runProductAgent("그림판에 빨간 로켓 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(rocket.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(rocket.taskProgress?.taskCompleted, false);
    assert.equal(rocket.taskProgress?.stage, "dry_run");

    const acquired = await runProductAgent(UTTERANCE, {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(acquired.trustedAcquisition?.decision, "published");
    assert.equal(acquired.trustedAcquisition?.taskCompleted, false);
    assert.equal(acquired.trustedAcquisition?.liveAssertions, "not_run");
    assert.equal(acquired.executions[0]?.actionId, "desktop.paint.draw_spaceship");
    assert.notEqual(acquired.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(acquired.executions[0]?.output.subject, "spaceship");
    assert.equal(acquired.executions[0]?.output.dryRun, true);
    assert.equal(acquired.executions[0]?.output.uiInteracted, false);
    assert.equal(acquired.taskProgress?.packagePublished, true);
    assert.equal(acquired.taskProgress?.runtimeExecuted, false);
    assert.equal(acquired.taskProgress?.taskCompleted, false);
    assert.equal(acquired.desktopContract?.completedForReal, false);

    const again = await runProductAgent("그림판에 우주선을 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(again.trustedAcquisition?.decision, "reuse");
    assert.equal(again.executions[0]?.actionId, "desktop.paint.draw_spaceship");

    const dragon = await runProductAgent("그림판에 드래곤을 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(dragon.status, "failed");
    assert.equal(dragon.executions.length, 0);
    assert.equal(dragon.trustedAcquisition?.decision, "gap");
    assert.notEqual(dragon.trustedAcquisition?.actionId, "desktop.paint.draw_spaceship");
    assert.equal(dragon.taskProgress?.stage, "capability_gap");

    const manifest = pkg.manifest;
    const bundle = await validateReleaseBundle(manifest, [
      { path: "action.json", contents: JSON.stringify(manifest) },
      { path: "handler.json", contents: JSON.stringify(pkg.handler) },
      { path: "plan.json", contents: JSON.stringify(pkg.plan) },
      { path: "test.json", contents: JSON.stringify(pkg.test) },
      { path: "handler.ts", contents: "export async function run() { return {}; }" },
    ]);
    assert.equal(bundle.ok, false);

    console.log("test-agent-phase28-creator-plan: ok");
    console.log(JSON.stringify({ liveSmoke: false, reason: "RIMVIO_PAINT_UI_SMOKE is not set" }));
  } finally {
    clearActionHandlers();
    if (prev === undefined) delete process.env.ACTION_PLATFORM_ROOT;
    else process.env.ACTION_PLATFORM_ROOT = prev;
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
