/**
 * Phase 2.12 — a second plan.json on windows_pointer_v1.
 * The flag plan stays. Live Paint starts only with --register-local, which publishes.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { compileShapePieces, rasterizePlanToBmp, type StoredDrawingPlan } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { registerCreatorDrawingPlan } from "../lib/action-platform/trusted-acquisition";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";

function sunPlan(): StoredDrawingPlan {
  const points: Array<[number, number]> = [];
  for (let step = 0; step < 8; step++) {
    const angle = -Math.PI / 2 + (step / 8) * Math.PI * 2;
    points.push([
      Math.min(0.96, Math.max(0.04, 0.5 + 0.22 * Math.cos(angle))),
      Math.min(0.96, Math.max(0.04, 0.46 + 0.22 * Math.sin(angle))),
    ]);
  }
  const compiled = compileShapePieces([{ id: "disk", color: "yellow", polygon: points }]);
  const plan: StoredDrawingPlan = {
    specVersion: "1",
    planId: "paint-creator-sun",
    executor: "windows_pointer_v1",
    subject: "sun",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: compiled.strokeCount,
    strokes: compiled.strokes,
    regions: compiled.regions,
    expectedAppearance: { disk: "yellow" },
    palettePolicy: "creator_registered_v1",
    triggers: ["태양"],
  };
  return JSON.parse(JSON.stringify(plan)) as StoredDrawingPlan;
}

function flagPlan(): StoredDrawingPlan {
  const compiled = compileShapePieces([
    {
      id: "pole",
      color: "black",
      polygon: [
        [0.3, 0.22],
        [0.38, 0.22],
        [0.38, 0.84],
        [0.3, 0.84],
      ],
    },
    {
      id: "cloth",
      color: "yellow",
      polygon: [
        [0.38, 0.22],
        [0.76, 0.22],
        [0.76, 0.52],
        [0.38, 0.52],
      ],
    },
  ]);
  return {
    specVersion: "1",
    planId: "paint-creator-flag",
    executor: "windows_pointer_v1",
    subject: "flag",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: compiled.strokeCount,
    strokes: compiled.strokes,
    regions: compiled.regions,
    expectedAppearance: { pole: "black", cloth: "yellow" },
    palettePolicy: "creator_registered_v1",
    triggers: ["깃발"],
  };
}

async function main(): Promise<void> {
  const sun = sunPlan();
  const flag = flagPlan();
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(sun), sun.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));
  assert.notEqual(sun.strokes, flag.strokes);

  const registerLocal = process.argv.includes("--register-local");
  const root = registerLocal
    ? path.join(process.cwd(), "data", "local-agent")
    : await mkdtemp(path.join(os.tmpdir(), "rimvio-p212-"));
  const prevRoot = process.env.ACTION_PLATFORM_ROOT;
  const prevHub = process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
  const prevEnv = process.env.RIMVIO_ENV;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";
  process.env.RIMVIO_ENV = "local_first";
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  try {
    const flagPath = path.join(root, "local-hub", "desktop.paint.draw_flag", "plan.json");
    let flagBefore = "";
    if (registerLocal) {
      flagBefore = await readFile(flagPath, "utf8");
    }
    const registered = await registerCreatorDrawingPlan(sun);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.actionId, "desktop.paint.draw_sun");
    assert.equal(registered.taskCompleted, false);
    if (registerLocal) {
      assert.equal(await readFile(flagPath, "utf8"), flagBefore);
      console.log("test-agent-phase212-second-plan: registered");
      console.log(JSON.stringify({ actionId: registered.actionId, strokes: sun.strokeCount, taskCompleted: false }));
      return;
    }

    const flagRegistered = await registerCreatorDrawingPlan(flag);
    assert.equal(flagRegistered.ok, true);
    await installDesktopPaintDrawHubPackage();

    const drawn = await runProductAgent("그림판에 태양 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(drawn.executions[0]?.actionId, "desktop.paint.draw_sun");
    assert.equal(drawn.executions[0]?.output.dryRun, true);
    assert.equal(drawn.taskProgress?.taskCompleted, false);

    const flagRun = await runProductAgent("그림판에 깃발 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(flagRun.executions[0]?.actionId, "desktop.paint.draw_flag");

    const red = await runProductAgent("그림판에 빨간 태양 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(red.executions.length, 0);
    assert.equal(red.trustedAcquisition?.decision, "rejected");
    const stored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_sun", "plan.json"), "utf8"),
    ) as StoredDrawingPlan;
    assert.equal(stored.strokes, sun.strokes);
    const flagStored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_flag", "plan.json"), "utf8"),
    ) as StoredDrawingPlan;
    assert.equal(flagStored.strokes, flag.strokes);

    const circle = await runProductAgent("그림판에 노란 동그라미 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(circle.executions[0]?.actionId, "desktop.paint.draw_shape");
    const rocket = await runProductAgent("그림판에 로켓 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(rocket.executions[0]?.actionId, "desktop.paint-draw");
    const dragon = await runProductAgent("그림판에 드래곤 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(dragon.executions.length, 0);

    console.log("test-agent-phase212-second-plan: ok");
    console.log(JSON.stringify({ liveSmoke: false, strokes: sun.strokeCount }));
  } finally {
    clearActionHandlers();
    if (prevRoot === undefined) delete process.env.ACTION_PLATFORM_ROOT;
    else process.env.ACTION_PLATFORM_ROOT = prevRoot;
    if (prevHub === undefined) delete process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
    else process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = prevHub;
    if (prevEnv === undefined) delete process.env.RIMVIO_ENV;
    else process.env.RIMVIO_ENV = prevEnv;
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    if (!registerLocal) await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
