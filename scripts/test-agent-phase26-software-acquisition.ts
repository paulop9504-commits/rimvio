/**
 * Phase 2.6 — Software acquisition infrastructure on the Phase 2.4 path.
 * No live winget, no arbitrary URL install, install ≠ user task.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCuratedSoftwareById } from "../lib/action-platform/software/catalog";
import { detectInstalledSoftware } from "../lib/action-platform/software/detect";
import { evaluateRedirect, safeDownload } from "../lib/action-platform/software/download";
import { assertSafeDownloadUrl, detectSoftwareCategory } from "../lib/action-platform/software/discover";
import { runOfficialInstaller } from "../lib/action-platform/software/install";
import { runSoftwareAcquisition } from "../lib/action-platform/software/pipeline";
import { searchWebSoftware } from "../lib/action-platform/software/providers";
import { publishSoftware } from "../lib/action-platform/software/registry";
import { verifySoftwareCandidate } from "../lib/action-platform/software/verify";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p26-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  delete process.env.RIMVIO_ALLOW_REAL_INSTALL;
  delete process.env.RIMVIO_ALLOW_REAL_DESKTOP;

  try {
    const mainCjs = await readFile(path.join(repoRoot, "apps/pc-desktop/src/main.cjs"), "utf8");
    assert.match(mainCjs, /사용자가 소프트웨어 설치를 거부/);
    assert.match(mainCjs, /설치·실행 스모크·업무 수행은 서로 다른 단계/);
    assert.doesNotMatch(mainCjs, /UAC\s*bypass|bypassUAC/i);

    const shotcut = getCuratedSoftwareById("sw.shotcut");
    assert.ok(shotcut);
    const facts = verifySoftwareCandidate(shotcut);
    assert.equal(facts.publisherIdentityInCatalog, true);
    assert.equal(facts.signatureVerified, false);
    assert.equal(facts.eligible, true);
    assert.equal(facts.free, true);
    assert.equal(facts.hashKnown, false);

    const paid = verifySoftwareCandidate({ ...shotcut, free: false });
    assert.equal(paid.free, false);
    assert.equal(paid.eligible, true);

    const badArch = verifySoftwareCandidate({ ...shotcut, architecture: ["arm64"] }, "ia32");
    assert.equal(badArch.architectureCompatible, false);
    assert.equal(badArch.eligible, false);

    const badHost = verifySoftwareCandidate({
      ...shotcut,
      officialWebsite: "http://shotcut.org/",
      trustLevel: "official_url",
    });
    assert.equal(badHost.officialWebsiteHttps, false);
    assert.equal(badHost.eligible, false);

    assert.equal(detectSoftwareCategory("무료 오피스 프로그램 설치"), "office");
    const office = await (await import("../lib/action-platform/software/discover")).discoverSoftwareCandidates(
      "무료 오피스 프로그램 설치해줘",
    );
    assert.equal(office.capabilityMiss, false);
    assert.ok(office.candidates.some((c) => c.softwareId === "sw.libreoffice"));

    const web = await searchWebSoftware();
    assert.equal(web.available, false);
    assert.equal(web.candidates.length, 0);

    assert.equal(assertSafeDownloadUrl("https://evil.example/mirror/setup.exe", ["shotcut.org"]).ok, false);
    assert.equal(evaluateRedirect("http://shotcut.org/a.exe", 0).ok, false);
    assert.equal(evaluateRedirect("https://shotcut.org/a.exe", 1).ok, false);
    assert.equal(evaluateRedirect("https://shotcut.org/a.exe", 0).ok, true);

    const blind = await detectInstalledSoftware(shotcut, {});
    assert.equal(blind.installed, null);
    assert.equal(blind.complete, false);
    assert.ok(blind.evidence.some((line) => line.includes("winget_not_probed")));

    const seen = await detectInstalledSoftware(
      { ...shotcut, knownRelativePaths: ["Vendor/app.exe"] },
      {
        probeWinget: async () => ({ installed: true, detail: "winget list mock", version: "1.2.3" }),
        fileExists: (abs) => abs.includes(`${path.sep}Vendor${path.sep}app.exe`),
      },
    );
    assert.equal(seen.installed, true);
    assert.equal(seen.version, "1.2.3");
    assert.equal(seen.source, "winget");
    assert.equal(seen.complete, true);

    const cancelled = await safeDownload({
      url: "https://shotcut.org/a.exe",
      allowedHosts: ["shotcut.org"],
      destDir: path.join(root, "cancel"),
      fileName: "a.exe",
      signal: AbortSignal.abort(),
      deps: {
        fetchToFile: async () => {
          throw new Error("must not fetch");
        },
      },
    });
    assert.equal(cancelled.ok, false);
    assert.match(cancelled.detail, /cancelled/);

    const htmlDir = path.join(root, "html");
    const html = await safeDownload({
      url: "https://shotcut.org/page",
      allowedHosts: ["shotcut.org"],
      destDir: htmlDir,
      fileName: "page.exe",
      deps: {
        fetchToFile: async ({ dest }) => {
          await writeFile(dest, Buffer.from("<html>ad</html>"));
          return { ok: true, bytes: 15, contentType: "text/html", detail: "ok" };
        },
      },
    });
    assert.equal(html.ok, false);
    await assert.rejects(() => access(path.join(htmlDir, "page.exe")));

    const outside = await runOfficialInstaller({
      installerPath: path.join(root, "not-ours.exe"),
      dryRun: false,
      allowRealInstall: true,
      allowDirectSpawn: true,
    });
    assert.equal(outside.ok, false);
    assert.match(outside.detail, /outside/);

    const base = getCuratedSoftwareById("sw.shotcut")!;
    await publishSoftware({
      ...base,
      softwareId: "sw.test.installer",
      name: "Test Editor",
      installationMethod: "official_installer",
      wingetId: null,
      packageType: "exe",
      officialDownloadUrl: "https://shotcut.org/app.exe",
      signaturePolicy: "prefer",
      hashPolicy: "prefer",
      sha256: null,
      knownRelativePaths: ["Vendor/app.exe"],
    });

    let spawned = 0;
    const unsigned = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      softwareId: "sw.test.installer",
      mode: "real",
      confirmInstall: true,
      preferOfficialDownload: true,
      verifySignature: async () => ({ status: "NotSigned", publisher: null, detail: "unsigned" }),
      downloadDeps: {
        fetchToFile: async ({ dest }) => {
          await writeFile(dest, Buffer.from("hello-installer"));
          return { ok: true, bytes: 15, contentType: "application/octet-stream", detail: "ok" };
        },
      },
      installDeps: {
        spawnInstaller: async () => {
          spawned += 1;
          return { ok: true, exitCode: 0, detail: "should not run" };
        },
      },
    });
    assert.equal(unsigned.accepted, false);
    assert.equal(unsigned.status, "verification_failed");
    assert.equal(unsigned.userTaskCompleted, false);
    assert.equal(spawned, 0);
    assert.equal(unsigned.capability?.userTaskReady, false);

    const fileHash = createHash("sha256").update(Buffer.from("hello-installer")).digest("hex");
    const mismatch = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      softwareId: "sw.test.installer",
      mode: "real",
      confirmInstall: true,
      preferOfficialDownload: true,
      approvedSha256: "ab".repeat(32),
      downloadDeps: {
        fetchToFile: async ({ dest }) => {
          await writeFile(dest, Buffer.from("hello-installer"));
          return { ok: true, bytes: 15, contentType: "application/octet-stream", detail: "ok" };
        },
      },
    });
    assert.equal(mismatch.status, "permission_denied");
    assert.equal(mismatch.blockedReason, "approved_file_mismatch");
    assert.notEqual(mismatch.download?.sha256, "ab".repeat(32));
    assert.equal(mismatch.download?.sha256, fileHash);

    const installed = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      softwareId: "sw.test.installer",
      mode: "real",
      confirmInstall: true,
      confirmUnverifiedSignature: true,
      confirmLaunch: true,
      preferOfficialDownload: true,
      approvedSha256: fileHash,
      fileExists: (abs) => abs.includes(`${path.sep}Vendor${path.sep}app.exe`),
      verifySignature: async () => ({ status: "NotSigned", publisher: null, detail: "unsigned" }),
      downloadDeps: {
        fetchToFile: async ({ dest }) => {
          await writeFile(dest, Buffer.from("hello-installer"));
          return { ok: true, bytes: 15, contentType: "application/octet-stream", detail: "ok" };
        },
      },
      installDeps: {
        spawnInstaller: async (file) => {
          assert.match(file, /rimvio-software-dl/);
          return { ok: true, exitCode: 0, detail: "mock spawn" };
        },
        launchProbe: async (exe) => {
          assert.match(exe, /app\.exe/);
          return { started: true, detail: "process started and stopped" };
        },
      },
    });
    assert.equal(installed.accepted, true, installed.message);
    assert.equal(installed.install?.installed, true);
    assert.equal(installed.install?.launchVerified, true);
    assert.equal(installed.userTaskCompleted, false);
    assert.equal(installed.capability?.hubActionReady, false);
    assert.equal(installed.capability?.userTaskReady, false);
    assert.ok(installed.lifecycle.includes("launch_verified"));
    assert.equal(installed.dataMode, "live");
    assert.ok(installed.phases && installed.phases.length >= 3);

    const exitOnly = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      softwareId: "sw.test.installer",
      mode: "real",
      confirmInstall: true,
      confirmUnverifiedSignature: true,
      preferOfficialDownload: true,
      fileExists: () => false,
      verifySignature: async () => ({ status: "Valid", publisher: "Meltytech, LLC", detail: "signed" }),
      downloadDeps: {
        fetchToFile: async ({ dest }) => {
          await writeFile(dest, Buffer.from("hello-installer"));
          return { ok: true, bytes: 15, contentType: "application/octet-stream", detail: "ok" };
        },
      },
      installDeps: {
        spawnInstaller: async () => ({ ok: true, exitCode: 0, detail: "exit 0" }),
      },
    });
    assert.equal(exitOnly.accepted, false);
    assert.equal(exitOnly.install?.installed, false);
    assert.match(exitOnly.install?.detail ?? "", /not deleted/);

    const timed = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      softwareId: "sw.shotcut",
      mode: "real",
      confirmInstall: true,
      installDeps: {
        runWinget: async () => ({
          ok: false,
          exitCode: null,
          stdout: "",
          stderr: "",
          detail: "winget timeout 10ms",
        }),
        probeInstalled: async () => ({ installed: false, detail: "not listed" }),
      },
    });
    assert.equal(timed.status, "install_timeout");
    assert.equal(timed.accepted, false);
    assert.equal(timed.userTaskCompleted, false);

    const already = await runSoftwareAcquisition({
      query: "영상 편집 프로그램 설치",
      mode: "real",
      confirmInstall: true,
      installDeps: {
        probeInstalled: async () => ({ installed: true, detail: "already installed mock" }),
        runWinget: async () => {
          throw new Error("must not install when probe says present");
        },
      },
    });
    assert.equal(already.status, "already_installed");
    assert.equal(already.install?.launchVerified, false);
    assert.equal(already.capability?.userTaskReady, false);
    assert.equal(already.dataMode, "live");

    const planned = await runSoftwareAcquisition({
      query: "무료 영상 편집 프로그램 설치",
      mode: "dry_run",
    });
    assert.equal(planned.status, "dry_run");
    assert.equal(planned.dataMode, "fixture");
    assert.equal(planned.verification?.signatureVerified, false);
    assert.equal(planned.capability?.userTaskReady, false);
    assert.ok(planned.lifecycle.includes("dry_run"));

    console.log("test-agent-phase26-software-acquisition: ok");
    console.log(
      JSON.stringify({
        catalogIdentity: true,
        webProviderOff: true,
        detectionIncomplete: true,
        signatureBlocked: true,
        hashBinding: true,
        launchSmokeSeparate: true,
        exitCodeNotEnough: true,
        timeoutHonest: true,
        userTaskNotCompleted: true,
        liveWinget: false,
        liveDownload: false,
      }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
