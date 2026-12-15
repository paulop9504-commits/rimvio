import os from "node:os";
import path from "node:path";

/**
 * Allowlisted roots for macos-local / Desktop IPC file ops.
 * Never expands to arbitrary disk.
 */
export function defaultAllowlistedRoots(homedir: string = os.homedir()): string[] {
  return [
    path.join(homedir, "Documents"),
    path.join(homedir, "Desktop"),
    path.join(homedir, "Downloads"),
    path.join(homedir, "Library", "Application Support", "Rimvio"),
    path.join(homedir, ".rimvio", "workspace"),
    path.join(os.tmpdir(), "rimvio-os-local"),
    path.join(os.tmpdir(), "rimvio-csv-merge"),
  ];
}

export function resolveSafePath(
  target: string,
  roots: string[] = defaultAllowlistedRoots(),
): { ok: true; absolute: string } | { ok: false; reason: string } {
  if (!target || typeof target !== "string") {
    return { ok: false, reason: "path required" };
  }
  if (target.includes("\0")) {
    return { ok: false, reason: "invalid path" };
  }
  let absolute: string;
  try {
    absolute = path.resolve(target);
  } catch {
    return { ok: false, reason: "path resolve failed" };
  }
  const normalized = path.normalize(absolute);
  for (const root of roots) {
    const rootAbs = path.normalize(path.resolve(root));
    const rel = path.relative(rootAbs, normalized);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return { ok: true, absolute: normalized };
    }
  }
  return { ok: false, reason: "path outside allowlisted roots (Documents/Desktop/Downloads/Rimvio workspace)" };
}

/** macOS app launch allowlist — Phase 2 MVP (no Accessibility automation claimed). */
export const MACOS_APP_ALLOWLIST: Record<string, { bundleId?: string; path: string; label: string }> = {
  textedit: {
    path: "/System/Applications/TextEdit.app",
    bundleId: "com.apple.TextEdit",
    label: "TextEdit",
  },
  preview: {
    path: "/System/Applications/Preview.app",
    bundleId: "com.apple.Preview",
    label: "Preview",
  },
  finder: {
    path: "/System/Library/CoreServices/Finder.app",
    bundleId: "com.apple.finder",
    label: "Finder",
  },
  calculator: {
    path: "/System/Applications/Calculator.app",
    bundleId: "com.apple.calculator",
    label: "Calculator",
  },
};

export function resolveMacosApp(appId: string): { ok: true; id: string; entry: (typeof MACOS_APP_ALLOWLIST)[string] } | { ok: false; reason: string } {
  const key = String(appId || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  const entry = MACOS_APP_ALLOWLIST[key];
  if (!entry) {
    return {
      ok: false,
      reason: `app "${appId}" is not on the macOS allowlist (textedit|preview|finder|calculator)`,
    };
  }
  return { ok: true, id: key, entry };
}
