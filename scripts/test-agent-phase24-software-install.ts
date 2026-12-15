/**
 * Phase 2.4 — Software Discovery & Safe Installation.
 * Curated catalog only; no arbitrary URL auto-install; install ≠ task done.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProductAgent } from "../lib/action-platform/agent";
import { parseIntent, discoverHubActions } from "../lib/action-platform/discovery";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import {
  installSoftwareDiscoverInstallHubPackage,
  SOFTWARE_DISCOVER_INSTALL_ACTION_ID,
} from "../lib/action-platform/hub-packages/software-discover-install";
import {
  assertSafeDownloadUrl,
  detectSoftwareCategory,
  discoverSoftwareCandidates,
} from "../lib/action-platform/software/discover";
import {
  resolveSoftwareAcquireMode,
  runSoftwareAcquisition,
} from "../lib/action-platform/software/pipeline";
import { safeDownload } from "../lib/action-platform/software/download";
import { buildWingetInstallArgv } from "../lib/action-platform/software/install";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p24-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  const prevOs = process.env.RIMVIO_OS_PLATFORM;
  process.env.RIMVIO_OS_PLATFORM = "windows";
  delete process.env.RIMVIO_ALLOW_REAL_INSTALL;
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;

  try {
    const mainCjs = readFileSync(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /approveSoftwareInstallOp|looksLikeSoftwareInstall/);
    assert.match(mainCjs, /RIMVIO_ALLOW_REAL_INSTALL/);
    assert.doesNotMatch(mainCjs, /new Agent Runtime|createAgentCore|tauri|UAC\s*bypass/i);

    await installSoftwareDiscoverInstallHubPackage();

    // A. Discovery
    assert.equal(detectSoftwareCategory("영상 편집 프로그램 설치해줘"), "video_edit");
    assert.equal(detectSoftwareCategory("이미지 편집 프로그램"), "image_edit");
    assert.equal(detectSoftwareCategory("PDF 열어줄 프로그램"), "pdf");
    assert.equal(detectSoftwareCategory("압축 풀어줘 7zip"), "archive");

    const video = await discoverSoftwareCandidates(
      "내 컴퓨터에 영상 편집 프로그램이 없는데 무료 프로그램 찾아서 설치해줘",
    );
    assert.equal(video.capabilityMiss, false);
    assert.ok(video.candidates.some((c) => c.softwareId === "sw.shotcut"));
    assert.equal(video.candidates[0]!.trustLevel, "curated_high");

    const unknown = await discoverSoftwareCandidates("양자 컴퓨터 시뮬레이터 설치해줘 xyzzy");
    assert.equal(unknown.capabilityMiss, true);

    // Bad URL
    const badHost = assertSafeDownloadUrl("https://evil-mirror.example/setup.exe", ["shotcut.org"]);
    assert.equal(badHost.ok, false);
    const http = assertSafeDownloadUrl("http://shotcut.org/a.exe", ["shotcut.org"]);
    assert.equal(http.ok, false);
    const okUrl = assertSafeDownloadUrl("https://shotcut.org/download/setup.exe", ["shotcut.org"]);
    assert.equal(okUrl.ok, true);

    // Intent / Hub bind
    const intent = parseIntent("무료 영상 편집 프로그램 찾아서 설치해줘");
    assert.ok(intent.needs.includes("software_acquire"), JSON.stringify(intent.needs));
    const hits = await discoverHubActions("영상 편집 프로그램 설치해줘", 8);
    assert.ok(hits.some((h) => h.action.id === SOFTWARE_DISCOVER_INSTALL_ACTION_ID));

    // Paint must not bind as software install
    const paint = await discoverHubActions("그림판에 빨간 로켓 그려줘", 8);
    assert.equal(
      paint.some((h) => h.action.id === SOFTWARE_DISCOVER_INSTALL_ACTION_ID),
      false,
    );

    // B. Download security (mock)
    const dlFail = await safeDownload({
      url: "https://softonic.com/malware.exe",
      allowedHosts: ["shotcut.org"],
      destDir: path.join(root, "dl"),
      fileName: "x.exe",
      deps: {
        fetchToFile: async () => {
          throw new Error("should not fetch");
        },
      },
    });
    assert.equal(dlFail.ok, false);

    const dlHash = await safeDownload({
      url: "https://shotcut.org/app.exe",
      allowedHosts: ["shotcut.org"],
      destDir: path.join(root, "dl2"),
      fileName: "app.exe",
      expectedSha256: "deadbeef",
      deps: {
        fetchToFile: async ({ dest }) => {
          const { writeFile } = await import("node:fs/promises");
          await writeFile(dest, Buffer.from("hello-installer"));
          return { ok: true, bytes: 15, contentType: "application/octet-stream", detail: "ok" };
        },
      },
    });
    assert.equal(dlHash.ok, false);
    assert.equal(dlHash.sha256Matched, false);

    // C. Dry-run agent
    assert.equal(resolveSoftwareAcquireMode({ allowRealInstall: true }), "dry_run");
    const dry = await runProductAgent(
      "내 컴퓨터에 영상 편집 프로그램이 없는데, 무료 프로그램 찾아서 설치해줘",
      { environment: "desktop", dryRun: true },
    );
    assert.equal(dry.status, "succeeded", dry.message);
    assert.equal(dry.executions[0]?.actionId, SOFTWARE_DISCOVER_INSTALL_ACTION_ID);
    assert.equal(dry.executions[0]?.output.dryRun, true);
    assert.equal(dry.executions[0]?.output.userTaskCompleted, false);
    assert.equal(dry.desktopContract?.completedForReal, false);
    assert.equal(dry.desktopContract?.operationStatus, "simulated");

    // Fixture
    const fix = await runSoftwareAcquisition({
      query: "무료 영상 편집 설치",
      mode: "fixture",
    });
    assert.equal(fix.accepted, true);
    assert.equal(fix.selected?.softwareId, "sw.shotcut");
    assert.equal(fix.userTaskCompleted, false);

    // Real blocked without confirm
    process.env.RIMVIO_ALLOW_REAL_INSTALL = "1";
    const blocked = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      mode: "real",
      confirmInstall: false,
    });
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.blockedReason, "user_not_approved");

    // Real with mock winget
    const installed = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      mode: "real",
      confirmInstall: true,
      confirmAdmin: true,
      installDeps: {
        runWinget: async (argv) => {
          assert.ok(argv.includes("--id"));
          assert.ok(argv.includes("Meltytech.Shotcut"));
          return { ok: true, exitCode: 0, stdout: "Successfully installed", stderr: "", detail: "ok" };
        },
        probeInstalled: async (id) => ({ installed: true, detail: `mock ${id}` }),
      },
    });
    assert.equal(installed.accepted, true, installed.message);
    assert.equal(installed.install?.installed, true);
    assert.equal(installed.userTaskCompleted, false);
    assert.ok(installed.lifecycle.includes("installed") || installed.lifecycle.includes("already_installed"));

    // Agent with confirm but env off → still dry (honesty)
    delete process.env.RIMVIO_ALLOW_REAL_INSTALL;
    const agentGated = await runProductAgent("영상 편집 프로그램 설치해줘", {
      environment: "desktop",
      dryRun: false,
      allowRealInstall: true,
      confirmSoftwareInstall: true,
    });
    assert.equal(agentGated.status, "succeeded", agentGated.message);
    assert.equal(agentGated.executions[0]?.output.dryRun, true, "env gate must block real install");
    assert.equal(agentGated.executions[0]?.output.userTaskCompleted, false);
    assert.equal(agentGated.desktopContract?.completedForReal, false);

    // Winget argv safety
    const argv = buildWingetInstallArgv("Meltytech.Shotcut");
    assert.deepEqual(argv.slice(0, 4), ["install", "--id", "Meltytech.Shotcut", "--exact"]);
    assert.throws(() => buildWingetInstallArgv("bad;id"));

    // Install denial UX marker
    assert.match(mainCjs, /사용자가 소프트웨어 설치를 거부/);

    console.log("test-agent-phase24-software-install: ok");
    console.log(
      JSON.stringify({
        curatedDiscovery: true,
        badUrlBlocked: true,
        hashMismatchBlocked: true,
        dryRunSimulated: true,
        confirmRequired: true,
        mockWingetInstall: true,
        userTaskNeverCompletedByInstall: true,
        ipcMarkers: true,
      }),
    );
  } finally {
    clearActionHandlers();
    if (prevOs === undefined) delete process.env.RIMVIO_OS_PLATFORM;
    else process.env.RIMVIO_OS_PLATFORM = prevOs;
    delete process.env.RIMVIO_ALLOW_REAL_INSTALL;
    delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
