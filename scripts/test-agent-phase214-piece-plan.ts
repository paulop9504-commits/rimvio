/**
 * Phase 2.14 — creator document is polygons. Registration compiles the stroke wire.
 * Live Paint starts only with --register-local, which publishes.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { acceptCreatorPlan, rasterizePlanToBmp } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { registerCreatorDrawingPlan } from "../lib/action-platform/trusted-acquisition";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";

const HEART_PLAN = `{
  "specVersion": "1",
  "planId": "paint-creator-heart",
  "executor": "windows_pointer_v1",
  "subject": "heart",
  "source": "creator",
  "triggers": ["하트"],
  "pieces": [
    {
      "id": "heart",
      "color": "red",
      "polygon": [[0.5, 0.8], [0.2, 0.52], [0.22, 0.32], [0.38, 0.28], [0.5, 0.42], [0.62, 0.28], [0.78, 0.32], [0.8, 0.52]]
    }
  ]
}`;

async function main(): Promise<void> {
  const accepted = acceptCreatorPlan(HEART_PLAN);
  assert.equal(accepted.ok, true);
  if (!accepted.ok) return;
  assert.equal(accepted.plan.subject, "heart");
  assert.equal(accepted.plan.palettePolicy, "creator_registered_v1");
  assert.equal("pieces" in accepted.plan, false);
  assert.equal(accepted.plan.expectedAppearance.heart, "red");
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(accepted.plan), accepted.plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));
  const green = HEART_PLAN.replace('"color": "red"', '"color": "green"');
  assert.equal(acceptCreatorPlan(green).ok, false);
  const owned = HEART_PLAN.replace('"subject": "heart"', '"subject": "rocket"');
  assert.equal(acceptCreatorPlan(owned).ok, false);
  const mixed = HEART_PLAN.replace('"pieces"', '"strokes": "1:0.100,0.100,0.200,0.100", "pieces"');
  assert.equal(acceptCreatorPlan(mixed).ok, false);

  const registerLocal = process.argv.includes("--register-local");
  const root = registerLocal
    ? path.join(process.cwd(), "data", "local-agent")
    : await mkdtemp(path.join(os.tmpdir(), "rimvio-p214-"));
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
      for (const id of ["desktop.paint.draw_flag", "desktop.paint.draw_sun", "desktop.paint.draw_dragon"]) {
        const file = path.join(root, "local-hub", id, "plan.json");
        kept.push({ file, body: await readFile(file, "utf8") });
      }
    }
    const registered = await registerCreatorDrawingPlan(HEART_PLAN);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.actionId, "desktop.paint.draw_heart");
    assert.equal(registered.taskCompleted, false);
    const stored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_heart", "plan.json"), "utf8"),
    ) as { strokes?: string; pieces?: unknown };
    assert.equal(stored.strokes, accepted.plan.strokes);
    assert.equal(stored.pieces, undefined);
    for (const item of kept) assert.equal(await readFile(item.file, "utf8"), item.body);
    if (registerLocal) {
      console.log("test-agent-phase214-piece-plan: registered");
      console.log(JSON.stringify({ actionId: registered.actionId, strokes: accepted.plan.strokeCount, taskCompleted: false }));
      return;
    }

    await installDesktopPaintDrawHubPackage();
    const drawn = await runProductAgent("그림판에 하트 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(drawn.executions[0]?.actionId, "desktop.paint.draw_heart");
    assert.equal(drawn.executions[0]?.output.dryRun, true);
    assert.equal(drawn.taskProgress?.taskCompleted, false);

    const blue = await runProductAgent("그림판에 파란 하트 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(blue.executions.length, 0);
    assert.equal(blue.trustedAcquisition?.decision, "rejected");
    const after = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_heart", "plan.json"), "utf8"),
    ) as { strokes?: string };
    assert.equal(after.strokes, accepted.plan.strokes);

    const rocket = await runProductAgent("그림판에 로켓 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(rocket.executions[0]?.actionId, "desktop.paint-draw");

    console.log("test-agent-phase214-piece-plan: ok");
    console.log(JSON.stringify({ liveSmoke: false, strokes: accepted.plan.strokeCount }));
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
