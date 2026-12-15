/**
 * P0 Agent Reliability — companion path contract · OS gate · need match · honesty · need-bound compose.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { parseIntent, discoverHubActions } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import {
  installDesktopPaintDrawHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
} from "../lib/action-platform/hub-packages/desktop-paint-draw";
import {
  platformRequestUnsupported,
  utteranceMentionsPaintApp,
} from "../lib/action-platform/need-gate";
import { deriveExecutionHonesty } from "../lib/action-platform/execution-honesty";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p0-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;

  try {
    // --- P0-1 companion wiring present in main.cjs ---
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /product-agent/);
    assert.match(mainCjs, /\/api\/platform\/agent\/run/);
    assert.match(mainCjs, /local-agent/);
    assert.match(mainCjs, /RIMVIO_PC_RUN_MODE/);

    await installDesktopPaintDrawHubPackage();

    // --- P0-2 OS mismatch ---
    process.env.RIMVIO_OS_PLATFORM = "windows";
    const mismatch = platformRequestUnsupported("Mac에서 그림판에 로켓을 그려줘");
    assert.ok(mismatch);
    const macOnWin = await runProductAgent("Mac에서 그림판에 로켓을 그려줘", {
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(macOnWin.status, "failed");
    assert.match(macOnWin.message, /요청 OS|Runtime|다릅니다/);
    assert.equal(macOnWin.executions.length, 0);

    // Windows paint allowed on windows
    const winPaint = await runProductAgent("Windows 그림판을 실행해서 로켓을 그려줘", {
      environment: "desktop",
      dryRun: true,
    });
    assert.equal(winPaint.status, "succeeded", winPaint.message);
    assert.equal(winPaint.executions[0]?.actionId, DESKTOP_PAINT_DRAW_ACTION_ID);
    assert.equal(winPaint.dryRun, true);
    assert.equal(winPaint.executionMode, "dry_run");
    assert.ok(winPaint.limitations?.some((l) => /Dry-run|OS/i.test(l)));

    // macOS override: windows paint not discoverable
    process.env.RIMVIO_OS_PLATFORM = "macos";
    const paintOnMac = await discoverHubActions("그림판에 빨간 로켓 그려줘", 8);
    assert.equal(paintOnMac.some((h) => h.action.id === DESKTOP_PAINT_DRAW_ACTION_ID), false);

    process.env.RIMVIO_OS_PLATFORM = "windows";

    // --- P0-3 Need matching ---
    assert.equal(utteranceMentionsPaintApp("화성에 로켓 그려줘"), false);
    const marsIntent = parseIntent("화성에 로켓 그려줘");
    assert.ok(marsIntent.needs.includes("illustration") || marsIntent.needs.includes("creative_drawing"));
    assert.equal(marsIntent.needs.includes("desktop_drawing"), false);

    const mars = await runProductAgent("화성에 로켓 그려줘", { dryRun: true, environment: "desktop" });
    assert.equal(mars.status, "failed", mars.message);
    assert.notEqual(mars.executions[0]?.actionId, DESKTOP_PAINT_DRAW_ACTION_ID);
    assert.ok(mars.capabilityNeed || mars.evidenceIds.length >= 1);

    const calendar = await runProductAgent("Hub에 없는 기능으로 일정 정리해줘");
    assert.equal(calendar.status, "failed");

    // --- P0-4 honesty fixture vs dry ---
    const stock = await runProductAgent("삼성전자 최근 주가를 분석해서 Excel 보고서를 만들어줘.");
    assert.equal(stock.status, "succeeded", stock.message);
    assert.ok(stock.plan.every((p) => p.actionId !== "research.sector-brief"), "P0-5 no sector hitchhiker");
    assert.ok(stock.plan.some((p) => p.actionId === "research.stock-brief"));
    assert.ok(stock.executionMode === "live" || stock.executionMode === "fixture" || stock.executionMode === "mixed");
    if (stock.executionMode === "fixture" || stock.dataMode === "fixture") {
      assert.ok(stock.limitations?.length || /fixture|샘플/i.test(stock.message));
    }

    const sector = await runProductAgent(
      "이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.",
    );
    assert.equal(sector.status, "succeeded");
    assert.equal(sector.plan[0]?.actionId, "research.sector-brief");
    assert.equal(sector.executionMode, "fixture");
    assert.ok(sector.limitations?.some((l) => /fixture|sample|샘플/i.test(l)));

    const honesty = deriveExecutionHonesty(winPaint, { dryRunRequested: true });
    assert.equal(honesty.executionMode, "dry_run");
    assert.equal(honesty.dryRun, true);

    // Need gate unit
    const ranked = await discoverHubActions("화성에 로켓 그려줘", 12);
    assert.equal(ranked.length, 0);

    console.log("test-agent-p0-reliability: ok");
    console.log(
      JSON.stringify({
        p0_1_companion_bridge: true,
        p0_2_os_gate: true,
        p0_3_need_match: true,
        p0_4_honesty: true,
        p0_5_need_bound: true,
      }),
    );
  } finally {
    clearActionHandlers();
    if (prevOs === undefined) delete process.env.RIMVIO_OS_PLATFORM;
    else process.env.RIMVIO_OS_PLATFORM = prevOs;
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
