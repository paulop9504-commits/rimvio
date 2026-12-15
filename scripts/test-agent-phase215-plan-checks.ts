/**
 * Phase 2.15 — a creator check must agree with each piece, then the raster.
 * Live Paint starts only with --register-local, which publishes.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { acceptCreatorPlan } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { registerCreatorDrawingPlan } from "../lib/action-platform/trusted-acquisition";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";
import { rasterizePlanToBmp } from "../lib/action-platform/drawing-plan";

const BOAT_PLAN = `{
  "specVersion": "1",
  "planId": "paint-creator-boat",
  "executor": "windows_pointer_v1",
  "subject": "boat",
  "source": "creator",
  "triggers": ["보트"],
  "pieces": [
    {
      "id": "hull",
      "color": "blue",
      "polygon": [[0.22, 0.52], [0.78, 0.52], [0.68, 0.74], [0.32, 0.74]]
    },
    {
      "id": "sail",
      "color": "yellow",
      "polygon": [[0.48, 0.2], [0.68, 0.52], [0.28, 0.52]]
    }
  ],
  "checks": [
    { "id": "hull", "color": "blue" },
    { "id": "sail", "color": "yellow" }
  ]
}`;

async function main(): Promise<void> {
  const mismatched = BOAT_PLAN.replace(
    '{ "id": "sail", "color": "yellow" }',
    '{ "id": "sail", "color": "red" }',
  );
  const rejected = acceptCreatorPlan(mismatched);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.match(rejected.reason, /검증 색이 조각과 다릅니다/);

  const accepted = acceptCreatorPlan(BOAT_PLAN);
  assert.equal(accepted.ok, true);
  if (!accepted.ok) return;
  assert.equal(accepted.plan.expectedAppearance.hull, "blue");
  assert.equal(accepted.plan.expectedAppearance.sail, "yellow");
  assert.equal("checks" in accepted.plan, false);
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(accepted.plan), accepted.plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));

  const registerLocal = process.argv.includes("--register-local");
  const root = registerLocal
    ? path.join(process.cwd(), "data", "local-agent")
    : await mkdtemp(path.join(os.tmpdir(), "rimvio-p215-"));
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
      for (const id of [
        "desktop.paint.draw_flag",
        "desktop.paint.draw_sun",
        "desktop.paint.draw_dragon",
        "desktop.paint.draw_heart",
      ]) {
        const file = path.join(root, "local-hub", id, "plan.json");
        kept.push({ file, body: await readFile(file, "utf8") });
      }
    }
    const bad = await registerCreatorDrawingPlan(mismatched);
    assert.equal(bad.ok, false);
    assert.equal(bad.taskCompleted, false);

    const registered = await registerCreatorDrawingPlan(BOAT_PLAN);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.actionId, "desktop.paint.draw_boat");
    assert.equal(registered.taskCompleted, false);
    for (const item of kept) assert.equal(await readFile(item.file, "utf8"), item.body);
    if (registerLocal) {
      console.log("test-agent-phase215-plan-checks: registered");
      console.log(JSON.stringify({ actionId: registered.actionId, strokes: accepted.plan.strokeCount, taskCompleted: false }));
      return;
    }

    await installDesktopPaintDrawHubPackage();
    const drawn = await runProductAgent("그림판에 보트 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(drawn.executions[0]?.actionId, "desktop.paint.draw_boat");
    assert.equal(drawn.executions[0]?.output.dryRun, true);
    assert.equal(drawn.taskProgress?.taskCompleted, false);

    const red = await runProductAgent("그림판에 빨간 보트 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(red.executions.length, 0);
    assert.equal(red.trustedAcquisition?.decision, "rejected");
    const stored = JSON.parse(
      await readFile(path.join(root, "local-hub", "desktop.paint.draw_boat", "plan.json"), "utf8"),
    ) as { strokes?: string; checks?: unknown };
    assert.equal(stored.strokes, accepted.plan.strokes);
    assert.equal(stored.checks, undefined);

    const rocket = await runProductAgent("그림판에 로켓 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(rocket.executions[0]?.actionId, "desktop.paint-draw");

    console.log("test-agent-phase215-plan-checks: ok");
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
