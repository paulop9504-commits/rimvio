/**
 * Phase 2.7 — trusted action packages.
 * Package publication is not the user's task. Live paint is not run here.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildPaintActionPackage, packageFileRejected, runActionPackageTest, validateActionPackage } from "../lib/action-platform/action-package";
import { runProductAgent } from "../lib/action-platform/agent";
import { decideAcquisition } from "../lib/action-platform/capability-acquisition/engine";
import { detectCapabilityGap } from "../lib/action-platform/capability-acquisition/gap";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { validateReleaseBundle } from "../lib/action-platform/release-package";
import { listTrustedExecutors, matchUtteranceToExecutor } from "../lib/action-platform/trusted-executor-registry";
import { buildDesktopPaintDrawManifest } from "../lib/action-platform/hub-packages/desktop-paint-draw";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p27-trust-"));
  const prev = process.env.ACTION_PLATFORM_ROOT;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  try {
    const ids = listTrustedExecutors().map((row) => row.executorId);
    assert.deepEqual(ids, ["text_stats_v1", "desktop_draw_fixture_v1", "windows_pointer_v1"]);
    assert.equal(listTrustedExecutors().some((row) => /excel/i.test(row.executorId)), false);

    const rocket = buildPaintActionPackage("rocket");
    assert.equal(validateActionPackage(rocket).ok, true);
    const tested = runActionPackageTest(rocket);
    assert.equal(tested.passed, true);
    assert.equal(tested.taskCompleted, false);
    assert.equal(tested.liveAssertions, "not_run");

    const tampered = buildPaintActionPackage("car");
    tampered.plan.strokes = "1:0.100,0.100,0.200,0.100";
    assert.equal(validateActionPackage(tampered).ok, false);

    const manifest = buildDesktopPaintDrawManifest();
    const rejected = await validateReleaseBundle(manifest, [
      { path: "action.json", contents: JSON.stringify(manifest) },
      { path: "handler.ts", contents: "export async function run() { return { accepted: true }; }" },
      { path: "handler.json", contents: JSON.stringify({ specVersion: "1", interpreter: "windows_pointer_v1", code: "powershell" }) },
    ]);
    assert.equal(rejected.ok, false);
    assert.equal(packageFileRejected("run.ps1", "Write-Output 1"), "executable file rejected: run.ps1");

    const unknown = await validateReleaseBundle(manifest, [
      { path: "action.json", contents: JSON.stringify(manifest) },
      { path: "handler.json", contents: JSON.stringify({ specVersion: "1", interpreter: "excel_v1" }) },
    ]);
    assert.equal(unknown.ok, false);

    assert.equal(decideAcquisition(detectCapabilityGap("그림판에 로켓을 그려줘", [])), "REUSE_EXISTING_ACTION");
    assert.equal(matchUtteranceToExecutor("그림판에 자동차 그려줘").compatibility, "compatible");
    assert.equal(matchUtteranceToExecutor("그림판에 용을 그려줘").compatibility, "partially_compatible");
    assert.equal(
      matchUtteranceToExecutor("Excel을 열어서 100개의 CSV 파일을 정리하고 차트를 만들어줘").compatibility,
      "unavailable",
    );

    const excel = await runProductAgent("Excel을 열어서 100개의 CSV 파일을 정리하고, 차트를 만들고, 오류가 있는 데이터를 별도 시트로 분류해줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(excel.status, "failed");
    assert.equal(excel.executions.length, 0);
    assert.equal(excel.trustedAcquisition?.decision, "gap");
    assert.equal(excel.trustedAcquisition?.taskCompleted, false);
    assert.equal(excel.desktopContract?.completedForReal, false);

    const acquired = await runProductAgent("그림판에서 로켓을 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(acquired.trustedAcquisition?.decision, "published");
    assert.equal(acquired.trustedAcquisition?.taskCompleted, false);
    assert.equal(acquired.trustedAcquisition?.liveAssertions, "not_run");
    assert.equal(acquired.status, "succeeded");
    assert.equal(acquired.executions[0]?.actionId, "desktop.paint.draw_rocket");
    assert.equal(acquired.executions[0]?.output.dryRun, true);
    assert.equal(acquired.executions[0]?.output.uiInteracted, false);
    assert.equal(acquired.desktopContract?.completedForReal, false);

    const car = await runProductAgent("그림판에 자동차를 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(car.trustedAcquisition?.decision, "published");
    assert.equal(car.executions[0]?.actionId, "desktop.paint.draw_car");
    assert.equal(car.executions[0]?.output.uiInteracted, false);
    assert.equal(car.desktopContract?.completedForReal, false);

    const mars = await runProductAgent("화성에 로켓을 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(mars.executions.length, 0);
    assert.notEqual(mars.trustedAcquisition?.decision, "published");

    const again = await runProductAgent("그림판에서 로켓을 그려줘", {
      includeLocalHub: true,
      dryRun: true,
      environment: "local_first",
    });
    assert.equal(again.trustedAcquisition?.decision, "reuse");
    assert.equal(again.executions[0]?.output.dryRun, true);

    console.log("test-agent-phase27-trusted-acquisition: ok");
    console.log(JSON.stringify({ packageTest: true, liveSmoke: false, taskCompletedByPublish: false }));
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
