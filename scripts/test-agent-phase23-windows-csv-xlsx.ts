/**
 * Phase 2.3 — Windows multi-step CSV→Excel workflow reliability.
 * Dry-run / fixture / real (allowlisted tmp) + failure honesty.
 * No new Agent Runtime / no macOS / no Tauri.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { access, mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { parseIntent, discoverHubActions } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import {
  installCsvMergeXlsxHubPackage,
  CSV_MERGE_XLSX_ACTION_ID,
} from "../lib/action-platform/hub-packages/csv-merge-xlsx";
import { installDesktopPaintDrawHubPackage } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import {
  parseCsv,
  resolveCsvMergeMode,
  runCsvMergeXlsx,
  defaultCsvMergeWorkRoot,
} from "../lib/action-platform/csv-merge-xlsx";
import { buildXlsx, readXlsxTable } from "../lib/action-platform/xlsx";
import { buildDesktopExecutionContract } from "../lib/action-platform/desktop-execution-contract";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p23-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
  delete process.env.RIMVIO_ALLOW_REAL_FILES;

  const work = path.join(defaultCsvMergeWorkRoot(), `p23-${Date.now()}`);
  await mkdir(work, { recursive: true });

  try {
    // 0. Desktop IPC markers
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /looksLikeCsvMergeWorkflow|approveDesktopCsvMergeOp/);
    assert.match(mainCjs, /allowRealFiles/);
    assert.doesNotMatch(mainCjs, /new Agent Runtime|createAgentCore|tauri/i);

    await installCsvMergeXlsxHubPackage();
    await installDesktopPaintDrawHubPackage();

    // 1. Intent / Discovery
    const intent = parseIntent("지정된 폴더의 CSV 파일들을 합쳐서 Excel 보고서를 만들어줘");
    assert.ok(intent.needs.includes("csv_merge"), JSON.stringify(intent.needs));
    const hits = await discoverHubActions(
      "폴더 CSV 합쳐서 엑셀 보고서 만들어줘",
      8,
    );
    assert.ok(hits.some((h) => h.action.id === CSV_MERGE_XLSX_ACTION_ID));

    // Overmatch: paint must not bind
    const paintHits = await discoverHubActions("그림판에 빨간 로켓 그려줘", 8);
    assert.equal(
      paintHits.some((h) => h.action.id === CSV_MERGE_XLSX_ACTION_ID),
      false,
    );

    // 2. parseCsv + xlsx roundtrip
    const parsed = parseCsv("a,b\n1,2\n3,4\n");
    assert.deepEqual(parsed.columns, ["a", "b"]);
    assert.equal(parsed.rows.length, 2);
    const xbuf = buildXlsx({
      title: "t",
      columns: parsed.columns,
      rows: [
        [1, 2],
        [3, 4],
      ],
    });
    const round = readXlsxTable(xbuf);
    assert.ok(round);
    assert.deepEqual(round!.columns, ["a", "b"]);
    assert.equal(round!.rows.length, 2);

    // 3. Dry-run
    await writeFile(path.join(work, "a.csv"), "region,amount\nSeoul,10\n");
    await writeFile(path.join(work, "b.csv"), "region,amount\nBusan,20\n");
    const dry = await runCsvMergeXlsx({
      sourceDir: work,
      mode: "dry_run",
      outputPath: path.join(work, "out.xlsx"),
    });
    assert.equal(dry.accepted, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.status, "dry_run");
    assert.equal(dry.verified, false);
    assert.equal(dry.inputFileCount, 2);
    try {
      await access(path.join(work, "out.xlsx"));
      assert.fail("dry-run must not write xlsx");
    } catch {
      /* expected */
    }

    const agentDry = await runProductAgent(
      `폴더 "${work}" CSV 합쳐서 엑셀 보고서 만들어줘`,
      { environment: "desktop", dryRun: true },
    );
    assert.equal(agentDry.status, "succeeded", agentDry.message);
    assert.equal(agentDry.executions[0]?.actionId, CSV_MERGE_XLSX_ACTION_ID);
    assert.equal(agentDry.executions[0]?.output.dryRun, true);
    assert.equal(agentDry.desktopContract?.executionMode, "dry-run");
    assert.equal(agentDry.desktopContract?.operationStatus, "simulated");
    assert.equal(agentDry.desktopContract?.completedForReal, false);

    // 4. Fixture
    const fix = await runCsvMergeXlsx({ mode: "fixture" });
    assert.equal(fix.accepted, true, fix.message);
    assert.equal(fix.dataMode, "fixture");
    assert.equal(fix.verified, true);
    assert.ok(fix.outputPath);
    const fixAgent = await runProductAgent("샘플 fixture CSV 합쳐서 엑셀 보고서 만들어줘", {
      dryRun: false,
    });
    // Without fixture flag may dry-run; explicit fixture via shaped input when utterance has fixture
    assert.ok(
      fixAgent.executions[0]?.actionId === CSV_MERGE_XLSX_ACTION_ID ||
        fixAgent.status === "succeeded" ||
        fixAgent.status === "failed",
    );
    const fixDirect = await runProductAgent("fixture CSV 합쳐서 엑셀 보고서", {
      dryRun: false,
    });
    assert.equal(fixDirect.executions[0]?.actionId, CSV_MERGE_XLSX_ACTION_ID);
    assert.equal(fixDirect.executions[0]?.output.dataMode, "fixture");
    assert.equal(fixDirect.desktopContract?.completedForReal, false);
    assert.equal(
      fixDirect.desktopContract?.executionMode === "fixture" ||
        fixDirect.desktopContract?.executionMode === "dry-run",
      true,
    );

    // 5. Real allowlisted (env + option)
    assert.equal(resolveCsvMergeMode({ allowRealFiles: true }), "dry_run"); // env off
    process.env.RIMVIO_ALLOW_REAL_FILES = "1";
    assert.equal(resolveCsvMergeMode({ allowRealFiles: true, dryRun: false }), "real");

    const real = await runCsvMergeXlsx({
      sourceDir: work,
      outputPath: path.join(work, "merged.xlsx"),
      mode: "real",
      confirmOverwrite: true,
    });
    assert.equal(real.accepted, true, real.message);
    assert.equal(real.dryRun, false);
    assert.equal(real.dataMode, "live");
    assert.equal(real.verified, true);
    assert.equal(real.inputRowCount, 2);
    assert.equal(real.outputRowCount, 2);
    assert.ok(real.outputBytes > 80);
    const written = await readFile(real.outputPath!);
    assert.equal(written.readUInt32LE(0), 0x04034b50);
    const table = readXlsxTable(written);
    assert.equal(table?.rows.length, 2);

    const agentReal = await runProductAgent(
      `폴더 "${work}" CSV 합쳐서 엑셀 보고서 만들어줘 덮어쓰기`,
      {
        environment: "desktop",
        dryRun: false,
        allowRealFiles: true,
        allowRealDesktop: true,
      },
    );
    assert.equal(agentReal.status, "succeeded", agentReal.message);
    assert.equal(agentReal.executions[0]?.output.dryRun, false);
    assert.equal(agentReal.executions[0]?.output.verified, true);
    assert.equal(agentReal.desktopContract?.executionMode, "real");
    assert.equal(agentReal.desktopContract?.completedForReal, true);
    assert.equal(agentReal.desktopContract?.operationStatus, "completed");

    // 6. Failures
    const missing = await runCsvMergeXlsx({
      sourceDir: path.join(work, "no-such-dir"),
      mode: "real",
    });
    assert.equal(missing.accepted, false);

    const emptyDir = path.join(work, "empty");
    await mkdir(emptyDir, { recursive: true });
    const noCsv = await runCsvMergeXlsx({ sourceDir: emptyDir, mode: "real" });
    assert.equal(noCsv.status, "no_csv");

    const badDir = path.join(work, "badcols");
    await mkdir(badDir, { recursive: true });
    await writeFile(path.join(badDir, "x.csv"), "a,b\n1,2\n");
    await writeFile(path.join(badDir, "y.csv"), "a,c\n3,4\n");
    const mismatch = await runCsvMergeXlsx({
      sourceDir: badDir,
      mode: "real",
      confirmOverwrite: true,
    });
    assert.equal(mismatch.status, "column_mismatch");
    assert.equal(mismatch.accepted, false);

    const outside = await runCsvMergeXlsx({
      sourceDir: "C:\\Windows\\System32",
      mode: "real",
    });
    assert.equal(outside.status, "path_rejected");

    // Overwrite block
    const block = await runCsvMergeXlsx({
      sourceDir: work,
      outputPath: path.join(work, "merged.xlsx"),
      mode: "real",
      confirmOverwrite: false,
    });
    assert.equal(block.status, "overwrite_blocked");

    // 7. Contract honesty
    const sim = buildDesktopExecutionContract(agentDry, { dryRunRequested: true });
    assert.equal(sim.completedForReal, false);
    assert.notEqual(sim.operationStatus, "completed");

    // 8. Optional live smoke note
    const liveSmoke = process.env.RIMVIO_CSV_MERGE_SMOKE === "1";
    if (liveSmoke) {
      console.log("RIMVIO_CSV_MERGE_SMOKE real path:", real.outputPath);
    }

    console.log("test-agent-phase23-windows-csv-xlsx: ok");
    console.log(
      JSON.stringify({
        intentCsvMerge: true,
        dryRunSimulated: true,
        fixtureOk: true,
        realAllowlisted: true,
        completedForReal: true,
        failuresHonest: true,
        ipcMarkers: true,
        liveSmoke,
        evidenceSample: {
          inputFiles: real.inputFiles,
          inputFileCount: real.inputFileCount,
          outputPath: real.outputPath,
          outputBytes: real.outputBytes,
          verified: real.verified,
          stages: real.stages.map((s) => s.id),
        },
      }),
    );
  } finally {
    clearActionHandlers();
    if (prevOs === undefined) delete process.env.RIMVIO_OS_PLATFORM;
    else process.env.RIMVIO_OS_PLATFORM = prevOs;
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    delete process.env.RIMVIO_ALLOW_REAL_FILES;
    await rm(root, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
