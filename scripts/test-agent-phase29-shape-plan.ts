/**
 * Phase 2.9 — a second creator plan compiled from polygons.
 * The mouse runtime stays windows_pointer_v1. Live Paint is not started here.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildPaintActionPackage, validateActionPackage } from "../lib/action-platform/action-package";
import { runProductAgent } from "../lib/action-platform/agent";
import { buildBuildingPlan, rasterizePlanToBmp } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";

const UTTERANCE = "그림판에 노란 벽 빨간 지붕 파란 문 건물 그려줘";

async function main(): Promise<void> {
  const plan = buildBuildingPlan(UTTERANCE);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.plan.subject, "building");
  assert.equal(plan.plan.executor, "windows_pointer_v1");
  assert.equal(plan.plan.source, "creator");
  assert.equal(plan.plan.expectedAppearance.wall, "yellow");
  assert.equal(plan.plan.expectedAppearance.roof, "red");
  assert.equal(plan.plan.expectedAppearance.door, "blue");
  assert.equal(plan.plan.expectedAppearance.window, "black");
  assert.ok(plan.plan.strokeCount > 0);
  assert.ok(plan.plan.strokeCount < 2000);

  const bmp = rasterizePlanToBmp(plan.plan);
  const colors = verifyPaintRegionColors(bmp, plan.plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));
  assert.equal(buildBuildingPlan("그림판에 초록 지붕 건물").ok, false);

  const pkg = buildPaintActionPackage("building", "yellow", UTTERANCE);
  assert.equal(validateActionPackage(pkg).ok, true);
  assert.equal(pkg.manifest.id, "desktop.paint.draw_building");
  assert.equal(pkg.handler.interpreter, "windows_pointer_v1");

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p29-"));
  const prev = process.env.ACTION_PLATFORM_ROOT;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  try {
    await installDesktopPaintDrawHubPackage();
    const acquired = await runProductAgent(UTTERANCE, {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(acquired.trustedAcquisition?.decision, "published");
    assert.equal(acquired.trustedAcquisition?.taskCompleted, false);
    assert.equal(acquired.executions[0]?.actionId, "desktop.paint.draw_building");
    assert.notEqual(acquired.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(acquired.executions[0]?.output.subject, "building");
    assert.equal(acquired.executions[0]?.output.dryRun, true);
    assert.equal(acquired.taskProgress?.taskCompleted, false);

    const again = await runProductAgent("그림판에 건물 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(again.trustedAcquisition?.decision, "reuse");
    assert.equal(again.executions[0]?.actionId, "desktop.paint.draw_building");

    console.log("test-agent-phase29-shape-plan: ok");
    console.log(JSON.stringify({ liveSmoke: false, strokes: plan.plan.strokeCount }));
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
