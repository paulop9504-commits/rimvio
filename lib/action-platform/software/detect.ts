/**
 * Installed-software probe. Unknown stays null — a miss is not proof of absence
 * unless a probe actually ran and reported not installed.
 */
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { InstalledSoftwareDetection, SoftwareManifest } from "@/lib/action-platform/software/types";

export type DetectDeps = {
  probeWinget?: (wingetId: string) => Promise<{ installed: boolean; detail: string; version?: string | null }>;
  fileExists?: (absPath: string) => boolean;
};

function installRoots(): string[] {
  const roots = [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Programs"),
  ];
  return roots.filter((root): root is string => Boolean(root));
}

export function resolveKnownExecutable(
  sw: SoftwareManifest,
  fileExists: (absPath: string) => boolean = existsSync,
): string | null {
  const relatives = sw.knownRelativePaths ?? [];
  for (const rel of relatives) {
    if (rel.includes("..") || path.isAbsolute(rel)) continue;
    for (const root of installRoots()) {
      const abs = path.join(root, rel);
      if (fileExists(abs)) return abs;
    }
  }
  return null;
}

export async function detectInstalledSoftware(
  sw: SoftwareManifest,
  deps: DetectDeps = {},
): Promise<InstalledSoftwareDetection> {
  const evidence: string[] = [];
  const fileExists = deps.fileExists ?? existsSync;
  const executablePath = resolveKnownExecutable(sw, fileExists);
  if (executablePath) evidence.push(`known_path:${executablePath}`);

  let wingetInstalled: boolean | null = null;
  let version: string | null = null;
  if (sw.wingetId && deps.probeWinget) {
    const probed = await deps.probeWinget(sw.wingetId);
    wingetInstalled = probed.installed;
    version = probed.version ?? null;
    evidence.push(probed.detail || (probed.installed ? "winget listed" : "winget not listed"));
  } else if (sw.wingetId) {
    evidence.push("winget_not_probed");
  }

  if (!deps.probeWinget && !executablePath) {
    return {
      probed: false,
      installed: null,
      version: null,
      publisher: null,
      executablePath: null,
      source: "not_probed",
      complete: false,
      evidence: evidence.length ? evidence : ["detection_incomplete"],
    };
  }

  const installed = wingetInstalled === true || Boolean(executablePath);
  const source = wingetInstalled === true ? "winget" : executablePath ? "known_path" : "none";
  return {
    probed: true,
    installed: deps.probeWinget || executablePath ? installed : null,
    version,
    publisher: installed ? sw.publisher : null,
    executablePath,
    source,
    complete: Boolean(version && executablePath),
    evidence,
  };
}
