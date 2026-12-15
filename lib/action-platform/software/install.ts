/**
 * Windows install via allowlisted winget argv — never free-form shell / UAC bypass.
 */
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { SoftwareManifest } from "@/lib/action-platform/software/types";

export type WingetResult = {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  detail: string;
};

export type InstallDeps = {
  runWinget?: (argv: string[]) => Promise<WingetResult>;
  probeInstalled?: (wingetId: string) => Promise<{ installed: boolean; detail: string }>;
  spawnInstaller?: (file: string) => Promise<{ ok: boolean; exitCode: number | null; detail: string }>;
  launchProbe?: (exe: string) => Promise<{ started: boolean; detail: string }>;
};

function defaultRunWinget(argv: string[]): Promise<WingetResult> {
  return new Promise((resolve) => {
    // Fixed binary — argv tokens only, no shell
    const child = spawn("winget.exe", argv, {
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timeoutMs = Number(process.env.RIMVIO_WINGET_TIMEOUT_MS || 120_000);
    const timer = setTimeout(() => {
      child.kill();
      resolve({
        ok: false,
        exitCode: null,
        stdout,
        stderr,
        detail: `winget timeout ${timeoutMs}ms`,
      });
    }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 120_000);
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8").slice(0, 8000);
    });
    child.stderr?.on("data", (c: Buffer) => {
      stderr += c.toString("utf8").slice(0, 4000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: null,
        stdout,
        stderr,
        detail: err.message,
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        exitCode: code,
        stdout,
        stderr,
        detail: code === 0 ? "winget exit 0" : `winget exit ${code ?? "?"}`,
      });
    });
  });
}

async function defaultProbeInstalled(wingetId: string): Promise<{ installed: boolean; detail: string }> {
  const result = await defaultRunWinget(["list", "--id", wingetId, "--exact"]);
  const installed =
    result.ok &&
    new RegExp(wingetId.replace(/\./g, "\\."), "i").test(result.stdout) &&
    !/No installed package found/i.test(result.stdout);
  return {
    installed,
    detail: installed ? `winget list found ${wingetId}` : result.detail || "not listed",
  };
}

/** Build allowlisted winget install argv for a curated package. */
export function buildWingetInstallArgv(wingetId: string): string[] {
  // Exact id only — no user free text
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/.test(wingetId)) {
    throw new Error("invalid winget id");
  }
  return [
    "install",
    "--id",
    wingetId,
    "--exact",
    "--accept-package-agreements",
    "--accept-source-agreements",
    "--disable-interactivity",
  ];
}

export async function installViaWinget(
  software: SoftwareManifest,
  deps: InstallDeps = {},
): Promise<{
  ok: boolean;
  exitCode: number | null;
  installed: boolean;
  launchVerified: boolean;
  detail: string;
  stdout: string;
}> {
  if (!software.wingetId) {
    return {
      ok: false,
      exitCode: null,
      installed: false,
      launchVerified: false,
      detail: "no wingetId on software manifest",
      stdout: "",
    };
  }
  if (software.trustLevel === "unverified" || software.trustLevel === "blocked") {
    return {
      ok: false,
      exitCode: null,
      installed: false,
      launchVerified: false,
      detail: `trustLevel=${software.trustLevel} — install blocked`,
      stdout: "",
    };
  }

  const run = deps.runWinget ?? defaultRunWinget;
  const probe = deps.probeInstalled ?? defaultProbeInstalled;

  const already = await probe(software.wingetId);
  if (already.installed) {
    return {
      ok: true,
      exitCode: 0,
      installed: true,
      launchVerified: false,
      detail: `already installed: ${already.detail}`,
      stdout: "",
    };
  }

  let argv: string[];
  try {
    argv = buildWingetInstallArgv(software.wingetId);
  } catch (error) {
    return {
      ok: false,
      exitCode: null,
      installed: false,
      launchVerified: false,
      detail: error instanceof Error ? error.message : "bad winget id",
      stdout: "",
    };
  }

  const result = await run(argv);
  // Exit code alone is insufficient — re-probe
  const after = await probe(software.wingetId);
  const installed = after.installed;
  return {
    ok: installed,
    exitCode: result.exitCode,
    installed,
    launchVerified: false,
    detail: installed
      ? `installed verified via winget list (${result.detail})`
      : `install not verified: ${result.detail}; probe=${after.detail}`,
    stdout: result.stdout,
  };
}

/**
 * Official installer — only inside the Rimvio download temp directory.
 * No silent UAC bypass. Spawn requires an injected runner or allowDirectSpawn.
 */
export function installerPathAllowed(installerPath: string): boolean {
  const root = path.resolve(path.join(os.tmpdir(), "rimvio-software-dl"));
  const resolved = path.resolve(installerPath);
  return resolved.startsWith(root + path.sep);
}

export async function runOfficialInstaller(input: {
  installerPath: string;
  dryRun: boolean;
  allowRealInstall: boolean;
  allowDirectSpawn?: boolean;
  spawnInstaller?: (file: string) => Promise<{ ok: boolean; exitCode: number | null; detail: string }>;
}): Promise<{ ok: boolean; exitCode: number | null; detail: string }> {
  if (input.dryRun || !input.allowRealInstall) {
    return {
      ok: false,
      exitCode: null,
      detail: "Dry-run/gated: official installer not executed",
    };
  }
  if (!installerPathAllowed(input.installerPath)) {
    return {
      ok: false,
      exitCode: null,
      detail: "installer path is outside rimvio-software-dl — blocked",
    };
  }
  if (input.spawnInstaller) {
    return input.spawnInstaller(input.installerPath);
  }
  if (input.allowDirectSpawn !== true) {
    return {
      ok: false,
      exitCode: null,
      detail: "direct installer spawn not approved",
    };
  }
  return new Promise((resolve) => {
    const child = spawn(input.installerPath, [], {
      windowsHide: false,
      shell: false,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    child.on("error", (err) => resolve({ ok: false, exitCode: null, detail: err.message }));
    setTimeout(
      () =>
        resolve({
          ok: true,
          exitCode: null,
          detail: "installer process spawned — user must complete UAC/UI; not auto-confirmed",
        }),
      500,
    );
  });
}
