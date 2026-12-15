/**
 * Phase 2.10 — polygons named in the utterance, still windows_pointer_v1.
 * Live Paint is not started here.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildPaintActionPackage, validateActionPackage } from "../lib/action-platform/action-package";
import { runProductAgent } from "../lib/action-platform/agent";
import { buildShapePlan, rasterizePlanToBmp } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { matchUtteranceToExecutor } from "../lib/action-platform/trusted-executor-registry";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";
import { normalizePaintSubject } from "../lib/action-platform/windows-paint";

const UTTERANCE = "그림판에 빨간 사각형이랑 파란 세모 그려줘";

async function main(): Promise<void> {
  assert.equal(normalizePaintSubject("shape"), "shape");
  assert.equal(matchUtteranceToExecutor(UTTERANCE).subject, "shape");
  assert.equal(matchUtteranceToExecutor("그림판에 우주선 그려줘").subject, "spaceship");
  assert.equal(matchUtteranceToExecutor("그림판에 건물 그려줘").subject, "building");

  const plan = buildShapePlan(UTTERANCE);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.plan.subject, "shape");
  assert.equal(plan.plan.executor, "windows_pointer_v1");
  assert.equal(plan.plan.expectedAppearance.shape1, "red");
  assert.equal(plan.plan.expectedAppearance.shape2, "blue");
  assert.equal(plan.plan.regions[0]?.id, "shape1");
  assert.equal(plan.plan.regions[1]?.id, "shape2");
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(plan.plan), plan.plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));

  const circle = buildShapePlan("그림판에 노란 동그라미 그려줘");
  assert.equal(circle.ok, true);
  if (circle.ok) assert.equal(circle.plan.expectedAppearance.shape1, "yellow");
  assert.equal(buildShapePlan("그림판에 초록 사각형 그려줘").ok, false);
  assert.equal(buildShapePlan("그림판에 세모 세모 세모 세모 세모").ok, false);

  const pkg = buildPaintActionPackage("shape", "red", UTTERANCE);
  assert.equal(validateActionPackage(pkg).ok, true);
  assert.equal(pkg.manifest.id, "desktop.paint.draw_shape");
  assert.equal(pkg.handler.interpreter, "windows_pointer_v1");

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p210-"));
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
    assert.equal(acquired.executions[0]?.actionId, "desktop.paint.draw_shape");
    assert.notEqual(acquired.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(acquired.executions[0]?.output.dryRun, true);
    assert.equal(acquired.taskProgress?.taskCompleted, false);

    const again = await runProductAgent("그림판에 노란 동그라미 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(again.executions[0]?.actionId, "desktop.paint.draw_shape");
    const stored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_shape", "plan.json"), "utf8"),
    ) as { expectedAppearance?: { shape1?: string }; strokeCount?: number };
    assert.equal(stored.expectedAppearance?.shape1, "yellow");
    assert.equal(stored.strokeCount, circle.ok ? circle.plan.strokeCount : 0);

    const green = await runProductAgent("그림판에 초록 사각형 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(green.executions.length, 0);
    assert.equal(green.trustedAcquisition?.decision, "rejected");

    console.log("test-agent-phase210-utterance-shapes: ok");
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
