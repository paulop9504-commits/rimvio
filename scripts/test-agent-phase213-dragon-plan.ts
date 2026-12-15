/**
 * Phase 2.13 — the dragon gap closes when a plan.json is registered.
 * Same executor. Flag and sun plans are not rewritten.
 * Live Paint starts only with --register-local, which publishes.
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

function dragonPlan(): StoredDrawingPlan {
  const compiled = compileShapePieces([
    {
      id: "tail",
      color: "black",
      polygon: [
        [0.14, 0.56],
        [0.32, 0.56],
        [0.32, 0.74],
        [0.14, 0.74],
      ],
    },
    {
      id: "body",
      color: "red",
      polygon: [
        [0.32, 0.5],
        [0.68, 0.5],
        [0.68, 0.74],
        [0.32, 0.74],
      ],
    },
    {
      id: "head",
      color: "yellow",
      polygon: [
        [0.62, 0.34],
        [0.82, 0.34],
        [0.82, 0.52],
        [0.62, 0.52],
      ],
    },
    {
      id: "wing",
      color: "blue",
      polygon: [
        [0.38, 0.5],
        [0.52, 0.26],
        [0.66, 0.5],
      ],
    },
  ]);
  const plan: StoredDrawingPlan = {
    specVersion: "1",
    planId: "paint-creator-dragon",
    executor: "windows_pointer_v1",
    subject: "dragon",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: compiled.strokeCount,
    strokes: compiled.strokes,
    regions: compiled.regions,
    expectedAppearance: { tail: "black", body: "red", head: "yellow", wing: "blue" },
    palettePolicy: "creator_registered_v1",
    triggers: ["드래곤"],
  };
  return JSON.parse(JSON.stringify(plan)) as StoredDrawingPlan;
}

async function main(): Promise<void> {
  const plan = dragonPlan();
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(plan), plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));

  const registerLocal = process.argv.includes("--register-local");
  const root = registerLocal
    ? path.join(process.cwd(), "data", "local-agent")
    : await mkdtemp(path.join(os.tmpdir(), "rimvio-p213-"));
  const prevRoot = process.env.ACTION_PLATFORM_ROOT;
  const prevHub = process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
  const prevEnv = process.env.RIMVIO_ENV;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";
  process.env.RIMVIO_ENV = "local_first";
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  try {
    const kept: Array<{ file: string; body: string }> = [];
    if (registerLocal) {
      for (const id of ["desktop.paint.draw_flag", "desktop.paint.draw_sun"]) {
        const file = path.join(root, "local-hub", id, "plan.json");
        kept.push({ file, body: await readFile(file, "utf8") });
      }
    } else {
      await installDesktopPaintDrawHubPackage();
      const missing = await runProductAgent("그림판에 드래곤 그려줘", {
        includeLocalHub: true,
        dryRun: true,
        environment: "local_first",
      });
      assert.equal(missing.executions.length, 0);
    }

    const registered = await registerCreatorDrawingPlan(plan);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.actionId, "desktop.paint.draw_dragon");
    assert.equal(registered.taskCompleted, false);
    for (const item of kept) assert.equal(await readFile(item.file, "utf8"), item.body);
    if (registerLocal) {
      console.log("test-agent-phase213-dragon-plan: registered");
      console.log(JSON.stringify({ actionId: registered.actionId, strokes: plan.strokeCount, taskCompleted: false }));
      return;
    }

    const drawn = await runProductAgent("그림판에 드래곤 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(drawn.executions[0]?.actionId, "desktop.paint.draw_dragon");
    assert.notEqual(drawn.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(drawn.executions[0]?.output.dryRun, true);
    assert.equal(drawn.taskProgress?.taskCompleted, false);

    const green = await runProductAgent("그림판에 초록 드래곤 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(green.executions.length, 0);
    assert.equal(green.trustedAcquisition?.decision, "rejected");
    const stored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_dragon", "plan.json"), "utf8"),
    ) as StoredDrawingPlan;
    assert.equal(stored.strokes, plan.strokes);

    const rocket = await runProductAgent("그림판에 로켓 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(rocket.executions[0]?.actionId, "desktop.paint-draw");

    console.log("test-agent-phase213-dragon-plan: ok");
    console.log(JSON.stringify({ liveSmoke: false, strokes: plan.strokeCount }));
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
