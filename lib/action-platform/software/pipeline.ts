/**
 * Phase 2.4 Software Acquisition pipeline (Hub logic — not Agent Core).
 * Discover → (approve) → download/verify optional → winget install → probe.
 * Install success ≠ user creative task completed.
 */
import os from "node:os";
import path from "node:path";
import {
  discoverSoftwareCandidates,
  utteranceRequestsSoftwareInstall,
} from "@/lib/action-platform/software/discover";
import { safeDownload, type DownloadDeps } from "@/lib/action-platform/software/download";
import { installViaWinget, type InstallDeps } from "@/lib/action-platform/software/install";
import { detectInstalledSoftware } from "@/lib/action-platform/software/detect";
import { launchSmokeTest } from "@/lib/action-platform/software/launch";
import { getSoftware, seedCuratedSoftwareRegistry } from "@/lib/action-platform/software/registry";
import { verifyAuthenticode } from "@/lib/action-platform/software/signature";
import { verifySoftwareCandidate } from "@/lib/action-platform/software/verify";
import { runOfficialInstaller } from "@/lib/action-platform/software/install";
import type {
  AcquisitionPhase,
  PostInstallCapability,
  SoftwareAcquisitionResult,
  SoftwareLifecycle,
  SoftwareManifest,
  SoftwareTrustDecision,
  SoftwareVerificationFacts,
} from "@/lib/action-platform/software/types";
import { getCuratedSoftwareById } from "@/lib/action-platform/software/catalog";

export type SoftwareAcquireMode = "dry_run" | "fixture" | "real";

export function resolveSoftwareAcquireMode(options: {
  dryRun?: boolean;
  allowRealInstall?: boolean;
  fixture?: boolean;
}): SoftwareAcquireMode {
  if (options.fixture === true) return "fixture";
  if (options.dryRun === true) return "dry_run";
  const envOk =
    process.env.RIMVIO_ALLOW_REAL_INSTALL === "1" ||
    process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1";
  if (envOk && options.allowRealInstall === true && options.dryRun !== true) return "real";
  return "dry_run";
}

function emptyDownload(): SoftwareAcquisitionResult["download"] {
  return {
    attempted: false,
    ok: false,
    url: null,
    path: null,
    bytes: 0,
    sha256: null,
    sha256Matched: null,
    https: false,
    hostAllowlisted: false,
    detail: "not attempted",
    signatureStatus: null,
  };
}

function emptyInstall(): SoftwareAcquisitionResult["install"] {
  return {
    attempted: false,
    ok: false,
    method: null,
    exitCode: null,
    installed: false,
    launchVerified: false,
    detail: "not attempted",
  };
}

function phasesOf(lifecycle: SoftwareLifecycle[]): AcquisitionPhase[] {
  return lifecycle.map((id, index, all) => {
    const last = index === all.length - 1;
    const blocked = id === "blocked" || id === "permission_denied" || id === "cancelled";
    const failed = /failed|timeout|unverified/.test(id);
    if (!last) return { id, status: "completed" };
    if (blocked) return { id, status: "blocked" };
    if (failed) return { id, status: "failed" };
    return { id, status: "completed" };
  });
}

function capabilityFor(sw: SoftwareManifest | null, installed: boolean): PostInstallCapability {
  return {
    softwareInstalled: installed,
    hubActionReady: false,
    userTaskReady: false,
    neededTags: sw?.capabilityTags.slice(0, 8) ?? [],
    message: installed
      ? "설치 확인과 업무 Capability는 별개입니다. Hub Action이 없으면 작업을 완료로 처리하지 않습니다."
      : "업무 수행 단계로 진행하지 않습니다.",
  };
}

function trustFor(verification: SoftwareVerificationFacts | null, approved: boolean): SoftwareTrustDecision[] {
  if (!verification) return [];
  return [
    {
      aspect: "publisher_catalog",
      state: verification.publisherIdentityInCatalog ? "catalog_identity" : "unverified",
      reason: verification.publisherIdentityInCatalog
        ? "catalog publisher and official HTTPS site — not a certificate"
        : verification.reasons.join(","),
    },
    {
      aspect: "hash",
      state: verification.hashKnown ? "hash_known" : "hash_unknown",
      reason: "SHA-256 is integrity only and does not establish publisher trust",
    },
    {
      aspect: "signature",
      state: "not_checked",
      reason: "Authenticode is not inferred from catalog metadata",
    },
    {
      aspect: "user_approval",
      state: approved ? "approved" : "not_approved",
      reason: approved ? "confirmInstall" : "install not approved",
    },
  ];
}

export async function runSoftwareAcquisition(input: {
  query: string;
  softwareId?: string | null;
  mode: SoftwareAcquireMode;
  confirmInstall?: boolean;
  confirmAdmin?: boolean;
  /** Prefer winget (default) vs attempt official URL download. */
  preferOfficialDownload?: boolean;
  downloadDeps?: DownloadDeps;
  installDeps?: InstallDeps;
  confirmLaunch?: boolean;
  confirmUnverifiedSignature?: boolean;
  approvedSha256?: string | null;
  verifySignature?: (filePath: string) => Promise<{ status: string; publisher: string | null; detail: string }>;
  fileExists?: (absPath: string) => boolean;
}): Promise<SoftwareAcquisitionResult> {
  const lifecycle: SoftwareLifecycle[] = [];
  const warnings: string[] = [];
  const query = String(input.query || "").trim();

  await seedCuratedSoftwareRegistry();

  const discovered = await discoverSoftwareCandidates(query);
  lifecycle.push("discovered");

  if (discovered.capabilityMiss || discovered.candidates.length === 0) {
    lifecycle.push("failed");
    return {
      accepted: false,
      status: "failed",
      message: discovered.message,
      dryRun: input.mode === "dry_run",
      dataMode: "fixture",
      lifecycle,
      query,
      category: discovered.category === "unknown" ? null : discovered.category,
      candidates: [],
      selected: null,
      download: emptyDownload(),
      install: emptyInstall(),
      userTaskCompleted: false,
      warnings,
      blockedReason: "capability_miss_or_no_curated_candidate",
      capability: capabilityFor(null, false),
      phases: phasesOf(lifecycle),
    };
  }

  lifecycle.push("candidate");
  const candidates = discovered.candidates.map((c) => ({
    softwareId: c.softwareId,
    name: c.name,
    publisher: c.publisher,
    trustLevel: c.trustLevel,
    free: c.free,
    wingetId: c.wingetId,
    officialWebsite: c.officialWebsite,
    matchScore: c.matchScore,
  }));

  let selectedFull: SoftwareManifest | null = null;
  if (input.softwareId) {
    selectedFull =
      getCuratedSoftwareById(input.softwareId) ??
      (await getSoftware(input.softwareId)) ??
      discovered.candidates.find((c) => c.softwareId === input.softwareId) ??
      null;
  } else {
    selectedFull = discovered.candidates[0]!;
  }

  if (!selectedFull) {
    lifecycle.push("failed");
    return {
      accepted: false,
      status: "failed",
      message: "선택한 softwareId가 카탈로그에 없습니다.",
      dryRun: input.mode !== "real",
      dataMode: "fixture",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected: null,
      download: emptyDownload(),
      install: emptyInstall(),
      userTaskCompleted: false,
      warnings,
      blockedReason: "software_not_found",
    };
  }

  if (selectedFull.trustLevel === "unverified" || selectedFull.trustLevel === "blocked") {
    lifecycle.push("blocked");
    return {
      accepted: false,
      status: "blocked",
      message: `신뢰 수준(${selectedFull.trustLevel})으로 설치를 차단했습니다.`,
      dryRun: true,
      dataMode: "fixture",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected: {
        softwareId: selectedFull.softwareId,
        name: selectedFull.name,
        publisher: selectedFull.publisher,
        version: selectedFull.version,
        trustLevel: selectedFull.trustLevel,
        installationMethod: selectedFull.installationMethod,
        officialDownloadUrl: selectedFull.officialDownloadUrl,
        wingetId: selectedFull.wingetId,
      },
      download: emptyDownload(),
      install: emptyInstall(),
      userTaskCompleted: false,
      warnings,
      blockedReason: "trust_level",
    };
  }

  const selected = {
    softwareId: selectedFull.softwareId,
    name: selectedFull.name,
    publisher: selectedFull.publisher,
    version: selectedFull.version,
    trustLevel: selectedFull.trustLevel,
    installationMethod: selectedFull.installationMethod,
    officialDownloadUrl: selectedFull.officialDownloadUrl,
    wingetId: selectedFull.wingetId,
  };

  const verification = verifySoftwareCandidate(selectedFull);
  const trust = trustFor(verification, input.confirmInstall === true);
  if (!verification.eligible) {
    lifecycle.push(verification.publisherIdentityInCatalog ? "verification_failed" : "publisher_unverified");
    return {
      accepted: false,
      status: verification.publisherIdentityInCatalog ? "verification_failed" : "publisher_unverified",
      message: `공식 출처 검증 실패: ${verification.reasons.join(", ")}`,
      dryRun: true,
      dataMode: "fixture",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected,
      download: emptyDownload(),
      install: emptyInstall(),
      userTaskCompleted: false,
      warnings,
      blockedReason: "verification_failed",
      verification,
      trust,
      capability: capabilityFor(selectedFull, false),
      phases: phasesOf(lifecycle),
    };
  }

  const detection = await detectInstalledSoftware(selectedFull, {
    probeWinget: input.mode === "real" ? input.installDeps?.probeInstalled : undefined,
    fileExists: input.fileExists,
  });

  // --- Dry-run / fixture: never download or install for real ---
  if (input.mode === "dry_run" || input.mode === "fixture") {
    lifecycle.push("dry_run");
    warnings.push(
      "Install alone does not complete the user's work request (e.g. video edit).",
    );
    if (input.mode === "fixture") {
      warnings.push("fixture acquisition — not live winget/download");
    }
    return {
      accepted: true,
      status: "dry_run",
      message:
        input.mode === "fixture"
          ? `Fixture: ${selected.name} (${selected.publisher}) 후보·승인 경로만 시뮬레이션. 실제 다운로드/설치 없음.`
          : `Dry-run: ${selected.name} 설치 계획을 준비했습니다. Publisher=${selected.publisher}, method=${selected.installationMethod}, winget=${selected.wingetId ?? "n/a"}. 실제 설치는 confirmInstall + RIMVIO_ALLOW_REAL_INSTALL=1 필요.`,
      dryRun: true,
      dataMode: "fixture",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected,
      download: {
        ...emptyDownload()!,
        detail: "dry-run — download skipped",
      },
      install: {
        ...emptyInstall()!,
        detail: "dry-run — install skipped",
      },
      userTaskCompleted: false,
      warnings,
      blockedReason: null,
      verification,
      detection,
      launch: {
        attempted: false,
        ok: false,
        detail: "dry-run — launch smoke skipped",
      },
      capability: capabilityFor(selectedFull, detection.installed === true),
      trust,
      phases: phasesOf(lifecycle),
    };
  }

  // --- Real: require explicit confirm ---
  if (input.confirmInstall !== true) {
    lifecycle.push("blocked");
    return {
      accepted: false,
      status: "blocked",
      message:
        "사용자 설치 승인이 없습니다 (confirmInstall=true 필요). 승인 없이 설치하지 않습니다.",
      dryRun: false,
      dataMode: "live",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected,
      download: emptyDownload(),
      install: emptyInstall(),
      userTaskCompleted: false,
      warnings,
      blockedReason: "user_not_approved",
    };
  }

  if (
    selectedFull.requiredPermissions.includes("optional.admin") &&
    input.confirmAdmin !== true
  ) {
    warnings.push("Admin may be required — confirmAdmin not set; winget/UAC may prompt user.");
  }

  lifecycle.push("approved");

  let download = emptyDownload();
  let install = emptyInstall();

  // Optional official download path (when preferOfficialDownload and URL is a file — catalog often points to HTML pages)
  if (
    input.preferOfficialDownload === true &&
    selectedFull.officialDownloadUrl &&
    selectedFull.installationMethod === "official_installer"
  ) {
    lifecycle.push("downloading");
    const destDir = path.join(os.tmpdir(), "rimvio-software-dl", selectedFull.softwareId);
    const dl = await safeDownload({
      url: selectedFull.officialDownloadUrl,
      allowedHosts: selectedFull.allowedDownloadHosts,
      destDir,
      fileName: `${selectedFull.softwareId}-setup.bin`,
      expectedSha256: selectedFull.hashPolicy === "require" ? selectedFull.sha256 : null,
      deps: input.downloadDeps,
    });
    download = {
      attempted: true,
      ok: dl.ok,
      url: dl.url,
      path: dl.path,
      bytes: dl.bytes,
      sha256: dl.sha256,
      sha256Matched: dl.sha256Matched,
      https: dl.https,
      hostAllowlisted: dl.hostAllowlisted,
      detail: dl.detail,
      signatureStatus: dl.signatureStatus,
    };
    if (!dl.ok) {
      lifecycle.push("failed");
      return {
        accepted: false,
        status: "failed",
        message: `다운로드/검증 실패: ${dl.detail}`,
        dryRun: false,
        dataMode: "live",
        lifecycle,
        query,
        category: discovered.category,
        candidates,
        selected,
        download,
        install,
        userTaskCompleted: false,
        warnings,
        blockedReason: "download_verify_failed",
      };
    }
    lifecycle.push("downloaded");
    lifecycle.push("download_verified");
    lifecycle.push("verified");
    if (
      input.approvedSha256 &&
      download.sha256 &&
      input.approvedSha256.toLowerCase() !== download.sha256.toLowerCase()
    ) {
      lifecycle.push("permission_denied");
      return {
        accepted: false,
        status: "permission_denied",
        message: "승인된 파일 해시와 다운로드 해시가 다릅니다. 설치하지 않습니다.",
        dryRun: false,
        dataMode: "live",
        lifecycle,
        query,
        category: discovered.category,
        candidates,
        selected,
        download,
        install,
        userTaskCompleted: false,
        warnings,
        blockedReason: "approved_file_mismatch",
        verification,
        detection,
        capability: capabilityFor(selectedFull, false),
        trust,
        phases: phasesOf(lifecycle),
      };
    }
  } else if (selectedFull.installationMethod === "winget") {
    download = {
      ...emptyDownload()!,
      detail: "winget method — package download delegated to winget source (not arbitrary URL)",
    };
  }

  // Install via winget (preferred for curated packages)
  if (selectedFull.wingetId && selectedFull.installationMethod === "winget") {
    lifecycle.push("installing");
    if (process.platform !== "win32" && !input.installDeps?.runWinget) {
      lifecycle.push("failed");
      install = {
        attempted: true,
        ok: false,
        method: "winget",
        exitCode: null,
        installed: false,
        launchVerified: false,
        detail: "winget install requires Windows (or test inject)",
      };
      return {
        accepted: false,
        status: "unsupported_platform",
        message: install.detail,
        dryRun: false,
        dataMode: "live",
        lifecycle,
        query,
        category: discovered.category,
        candidates,
        selected,
        download,
        install,
        userTaskCompleted: false,
        warnings,
        blockedReason: "unsupported_platform",
      };
    }

    const inst = await installViaWinget(selectedFull, input.installDeps);
    install = {
      attempted: true,
      ok: inst.ok,
      method: "winget",
      exitCode: inst.exitCode,
      installed: inst.installed,
      launchVerified: inst.launchVerified,
      detail: inst.detail,
    };
    if (inst.installed && /already installed/i.test(inst.detail)) {
      lifecycle.push("already_installed");
    } else if (inst.installed) {
      lifecycle.push("installed");
    } else if (/timeout/i.test(inst.detail)) {
      lifecycle.push("install_timeout");
    } else {
      lifecycle.push("failed");
    }

    const launch = await launchSmokeTest({
      executablePath: detection.executablePath,
      confirmLaunch: input.confirmLaunch === true,
      spawnProbe: input.installDeps?.launchProbe,
    });
    if (launch.attempted && launch.ok) {
      lifecycle.push("launch_verified");
      install = { ...install, launchVerified: true };
    } else if (launch.attempted && !launch.ok) {
      lifecycle.push("launch_failed");
    }
    const launchFailed = launch.attempted && !launch.ok;

    return {
      accepted: inst.installed && !launchFailed,
      status: launchFailed
        ? "launch_failed"
        : lifecycle.includes("install_timeout")
          ? "install_timeout"
          : inst.installed
            ? /already installed/i.test(inst.detail)
              ? "already_installed"
              : "installed"
            : "failed",
      message: inst.installed
        ? `${selected.name} 설치가 확인되었습니다. 사용자 본 작업(편집 등)은 별도 Hub Action/UI Automation이 필요합니다 — 설치만으로 완료 처리하지 않습니다.`
        : `설치 실패 또는 미검증: ${inst.detail}`,
      dryRun: false,
      dataMode: "live",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected,
      download,
      install,
      userTaskCompleted: false,
      warnings: [
        ...warnings,
        "userTaskCompleted=false — acquisition ≠ work completion",
      ],
      blockedReason: inst.installed && !launchFailed ? null : launchFailed ? "launch_failed" : "install_failed",
      verification,
      detection,
      launch,
      capability: capabilityFor(selectedFull, inst.installed),
      trust: [
        ...trust,
        { aspect: "launch", state: launch.ok ? "launch_verified" : "not_launched", reason: launch.detail },
      ],
      phases: phasesOf(lifecycle),
    };
  }

  if (
    selectedFull.installationMethod === "official_installer" &&
    download?.ok &&
    download.path
  ) {
    const signature = await verifyAuthenticode({
      filePath: download.path,
      expectedPublisher: selectedFull.publisher,
      check: input.verifySignature,
    });
    download = {
      ...download,
      signatureStatus:
        signature.status === "signed" ||
        signature.status === "unsigned" ||
        signature.status === "mismatch" ||
        signature.status === "unavailable"
          ? signature.status
          : "not_checked",
    };
    const signatureBlocks =
      selectedFull.signaturePolicy === "require"
        ? signature.status !== "signed"
        : selectedFull.signaturePolicy === "prefer" &&
          signature.status !== "signed" &&
          input.confirmUnverifiedSignature !== true;
    if (signatureBlocks) {
      lifecycle.push("verification_failed");
      warnings.push("hash match does not establish publisher trust");
      return {
        accepted: false,
        status: "verification_failed",
        message: `서명 검증 실패 또는 미확인 (${signature.detail}). 설치하지 않습니다.`,
        dryRun: false,
        dataMode: "live",
        lifecycle,
        query,
        category: discovered.category,
        candidates,
        selected,
        download,
        install,
        userTaskCompleted: false,
        warnings,
        blockedReason: "signature_unverified",
        verification,
        detection,
        capability: capabilityFor(selectedFull, false),
        trust: [
          ...trust,
          { aspect: "signature", state: signature.status, reason: signature.detail },
        ],
        phases: phasesOf(lifecycle),
      };
    }

    lifecycle.push("install_approved");
    lifecycle.push("installing");
    const spawned = await runOfficialInstaller({
      installerPath: download.path,
      dryRun: false,
      allowRealInstall: true,
      spawnInstaller: input.installDeps?.spawnInstaller,
    });
    const after = await detectInstalledSoftware(selectedFull, {
      probeWinget: input.installDeps?.probeInstalled,
      fileExists: input.fileExists,
    });
    const installed = after.installed === true;
    install = {
      attempted: true,
      ok: installed,
      method: "official_installer",
      exitCode: spawned.exitCode,
      installed,
      launchVerified: false,
      detail: installed
        ? `installer finished (${spawned.detail}); presence re-checked`
        : `installer did not yield a detected install (${spawned.detail}). Existing user data was not deleted.`,
    };
    lifecycle.push(installed ? "installed" : "failed");
    const launch = await launchSmokeTest({
      executablePath: after.executablePath,
      confirmLaunch: input.confirmLaunch === true && installed,
      spawnProbe: input.installDeps?.launchProbe,
    });
    if (launch.attempted && launch.ok) {
      lifecycle.push("launch_verified");
      install = { ...install, launchVerified: true };
    } else if (launch.attempted && !launch.ok) {
      lifecycle.push("launch_failed");
    }
    return {
      accepted: installed && !(launch.attempted && !launch.ok),
      status:
        launch.attempted && !launch.ok ? "launch_failed" : installed ? "installed" : "failed",
      message: installed
        ? `${selected.name} 설치 파일을 확인했습니다. 업무 Capability는 별도입니다.`
        : install.detail,
      dryRun: false,
      dataMode: "live",
      lifecycle,
      query,
      category: discovered.category,
      candidates,
      selected,
      download,
      install,
      userTaskCompleted: false,
      warnings: [...warnings, "userTaskCompleted=false — acquisition ≠ work completion"],
      blockedReason: installed ? null : "install_failed",
      verification,
      detection: after,
      launch,
      capability: capabilityFor(selectedFull, installed),
      trust: [
        ...trust,
        { aspect: "signature", state: signature.status, reason: signature.detail },
        { aspect: "launch", state: launch.ok ? "launch_verified" : "not_launched", reason: launch.detail },
      ],
      phases: phasesOf(lifecycle),
    };
  }

  lifecycle.push("failed");
  return {
    accepted: false,
    status: "failed",
    message: "지원하는 설치 방법(winget)이 없거나 official installer 실실행이 게이트되었습니다.",
    dryRun: false,
    dataMode: "live",
    lifecycle,
    query,
    category: discovered.category,
    candidates,
    selected,
    download,
    install,
    userTaskCompleted: false,
    warnings,
    blockedReason: "no_install_method",
  };
}

export { utteranceRequestsSoftwareInstall };
