/**
 * Phase 2.11 — a creator registers plan.json. No per-picture compiler.
 * Live Paint is not started unless this file is run with --register-local,
 * which only publishes the plan into the local hub.
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { packageFileRejected } from "../lib/action-platform/action-package";
import { acceptCreatorPlan, compileShapePieces, rasterizePlanToBmp, type StoredDrawingPlan } from "../lib/action-platform/drawing-plan";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { registerCreatorDrawingPlan } from "../lib/action-platform/trusted-acquisition";
import { verifyPaintRegionColors } from "../lib/action-platform/windows-ui-interact";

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
  const plan: StoredDrawingPlan = {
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
  return JSON.parse(JSON.stringify(plan)) as StoredDrawingPlan;
}

async function main(): Promise<void> {
  const plan = flagPlan();
  const colors = verifyPaintRegionColors(rasterizePlanToBmp(plan), plan.regions);
  assert.equal(colors.passed, true, JSON.stringify(colors));
  assert.equal(packageFileRejected("handler.ts", "export {}"), "executable file rejected: handler.ts");
  assert.equal(acceptCreatorPlan({ ...plan, subject: "rocket" }).ok, false);
  assert.equal(acceptCreatorPlan({ ...plan, triggers: ["로켓"] }).ok, false);
  assert.equal(acceptCreatorPlan({ ...plan, strokes: "powershell" }).ok, false);

  const registerLocal = process.argv.includes("--register-local");
  const root = registerLocal
    ? path.join(process.cwd(), "data", "local-agent")
    : await mkdtemp(path.join(os.tmpdir(), "rimvio-p211-"));
  const prevRoot = process.env.ACTION_PLATFORM_ROOT;
  const prevHub = process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
  const prevEnv = process.env.RIMVIO_ENV;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";
  process.env.RIMVIO_ENV = "local_first";
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  try {
    const registered = await registerCreatorDrawingPlan(plan);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.actionId, "desktop.paint.draw_flag");
    assert.equal(registered.taskCompleted, false);
    const dir = path.join(root, "local-hub", "desktop.paint.draw_flag");
    const files = await readdir(dir);
    assert.equal(files.some((file) => /\.(ts|ps1|cmd|bat|dll|exe|py)$/i.test(file)), false);
    const stored = JSON.parse(await readFile(path.join(dir, "plan.json"), "utf8")) as StoredDrawingPlan;
    assert.equal(stored.strokes, plan.strokes);
    assert.deepEqual(stored.triggers, ["깃발"]);
    if (registerLocal) {
      console.log("test-agent-phase211-creator-register: registered");
      console.log(JSON.stringify({ actionId: registered.actionId, strokes: plan.strokeCount, taskCompleted: false }));
      return;
    }

    await installDesktopPaintDrawHubPackage();
    const drawn = await runProductAgent("그림판에 깃발 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(drawn.executions[0]?.actionId, "desktop.paint.draw_flag");
    assert.notEqual(drawn.executions[0]?.actionId, "desktop.paint-draw");
    assert.equal(drawn.executions[0]?.output.dryRun, true);
    assert.equal(drawn.taskProgress?.taskCompleted, false);

    const yellow = await runProductAgent("그림판에 노란 깃발 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(yellow.executions[0]?.actionId, "desktop.paint.draw_flag");
    const afterYellow = JSON.parse(await readFile(path.join(dir, "plan.json"), "utf8")) as StoredDrawingPlan;
    assert.equal(afterYellow.strokes, plan.strokes);

    const red = await runProductAgent("그림판에 빨간 깃발 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(red.executions.length, 0);
    assert.equal(red.trustedAcquisition?.decision, "rejected");
    const green = await runProductAgent("그림판에 초록 깃발 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(green.executions.length, 0);
    assert.equal(green.trustedAcquisition?.decision, "rejected");
    const afterReject = JSON.parse(await readFile(path.join(dir, "plan.json"), "utf8")) as StoredDrawingPlan;
    assert.equal(afterReject.strokes, plan.strokes);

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

    console.log("test-agent-phase211-creator-register: ok");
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
