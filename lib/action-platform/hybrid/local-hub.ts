import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { readdir } from "node:fs/promises";
import {
  createInterpreterHandler,
  isAllowedInterpreter,
} from "@/lib/action-platform/release-interpreters";
import {
  parseHandlerSpec,
  validateReleaseBundle,
  type HubHandlerSpec,
} from "@/lib/action-platform/release-package";
import {
  getActionHandler,
  registerActionHandler,
  unregisterActionHandler,
} from "@/lib/action-platform/runtime-handlers";
import { ensureDir, platformRoot, readJson, removeDir, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { ActionManifest, ReleasePackage } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

export type LocalHubDeployment = "published" | "disabled";

export type LocalHubEntry = {
  actionId: string;
  version: string;
  source: "local" | "imported_cloud";
  path: string;
  updatedAt: string;
  manifest: ActionManifest;
  deployment: LocalHubDeployment;
  /** True when invoke_registered handler was installed from handler.json. */
  runtimeHandlerInstalled: boolean;
  interpreter?: string;
};

function localHubRoot(): string {
  return path.join(platformRoot(), "local-hub");
}

function entryDir(actionId: string): string {
  return path.join(localHubRoot(), safeSegment(actionId));
}

const localHubPolicy = new AsyncLocalStorage<{ includeLocalHub?: boolean }>();

/** Per-request override (Desktop Agent run) — avoids mutating process.env under concurrency. */
export function runWithLocalHubPolicy<T>(includeLocalHub: boolean | undefined, fn: () => Promise<T>): Promise<T> {
  return localHubPolicy.run({ includeLocalHub }, fn);
}

/** Desktop / local-first (or explicit test flag) — SaaS Agent stays Cloud Hub only. */
export function shouldIncludeLocalHub(): boolean {
  const override = localHubPolicy.getStore()?.includeLocalHub;
  if (override !== undefined) return override;
  if (process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB === "1") return true;
  if (process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB === "0") return false;
  const env = (process.env.RIMVIO_ENV ?? process.env.ACTION_PLATFORM_ENV ?? "").toLowerCase();
  return env === "desktop" || env === "local_first";
}

async function writeEntry(entry: LocalHubEntry): Promise<void> {
  await writeJson(path.join(entry.path, "entry.json"), entry);
  await writeJson(path.join(entry.path, "action.json"), entry.manifest);
}

export async function listLocalHubActions(): Promise<LocalHubEntry[]> {
  const root = localHubRoot();
  let ids: string[] = [];
  try {
    ids = await readdir(root);
  } catch {
    return [];
  }
  const entries: LocalHubEntry[] = [];
  for (const id of ids) {
    const meta = await readJson<LocalHubEntry>(path.join(root, safeSegment(id), "entry.json"));
    if (!meta?.manifest) continue;
    entries.push({
      ...meta,
      deployment: meta.deployment === "disabled" ? "disabled" : "published",
      runtimeHandlerInstalled: Boolean(meta.runtimeHandlerInstalled),
    });
  }
  return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getLocalHubEntry(actionId: string): Promise<LocalHubEntry | null> {
  const meta = await readJson<LocalHubEntry>(path.join(entryDir(actionId), "entry.json"));
  if (!meta?.manifest) return null;
  return {
    ...meta,
    deployment: meta.deployment === "disabled" ? "disabled" : "published",
    runtimeHandlerInstalled: Boolean(meta.runtimeHandlerInstalled),
  };
}

export async function listExecutableLocalHubActions(): Promise<ActionManifest[]> {
  if (!shouldIncludeLocalHub()) return [];
  const rows = await listLocalHubActions();
  return rows.filter((row) => row.deployment === "published").map((row) => structuredClone(row.manifest));
}

function needsReleaseHandler(manifest: ActionManifest): boolean {
  return manifest.steps.some((step) => step.type === "invoke_registered");
}

async function installHandlerFromDir(actionId: string, dir: string): Promise<{ installed: boolean; interpreter?: string }> {
  const install = await readJson<HubHandlerSpec & { interpreter?: string }>(path.join(dir, "install.json"));
  if (!install?.interpreter) return { installed: false };
  if (!isAllowedInterpreter(install.interpreter)) {
    throw new Error(`Local Hub blocked interpreter ${install.interpreter}`);
  }
  registerActionHandler(actionId, createInterpreterHandler(install.interpreter));
  return { installed: true, interpreter: install.interpreter };
}

/** Manifest-only put (no invoke_registered auto-exec). Prefer publishLocalHubReleasePackage for handlers. */
export async function putLocalHubAction(
  manifest: ActionManifest,
  source: LocalHubEntry["source"] = "local",
): Promise<LocalHubEntry> {
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  if (needsReleaseHandler(parsed.manifest)) {
    throw new Error(
      "invoke_registered Local Hub Actions require publishLocalHubReleasePackage (handler.json + allowlisted interpreter)",
    );
  }
  const dir = entryDir(parsed.manifest.id);
  await ensureDir(dir);
  const entry: LocalHubEntry = {
    actionId: parsed.manifest.id,
    version: parsed.manifest.version,
    source,
    path: dir,
    updatedAt: new Date().toISOString(),
    manifest: parsed.manifest,
    deployment: "published",
    runtimeHandlerInstalled: false,
  };
  await writeEntry(entry);
  return entry;
}

export type LocalHubReleaseInput = {
  manifest: ActionManifest;
  release?: Pick<ReleasePackage, "id" | "verified" | "readyToPublish">;
  bundleFiles: Array<{ path: string; contents: string }>;
  source?: LocalHubEntry["source"];
};

/**
 * Local Hub publish — same Release Package shape as Cloud Hub.
 * Installs allowlisted Runtime handler for invoke_registered (no eval).
 */
export async function publishLocalHubReleasePackage(input: LocalHubReleaseInput): Promise<LocalHubEntry> {
  const { manifest, bundleFiles, source = "local" } = input;
  if (input.release && (!input.release.verified || !input.release.readyToPublish)) {
    throw new Error("Local Hub Release Package is not verified / readyToPublish");
  }
  const gate = await validateReleaseBundle(manifest, bundleFiles);
  if (!gate.ok) throw new Error(gate.errors.join("; "));

  const dir = entryDir(manifest.id);
  await ensureDir(dir);
  const { writeFile } = await import("node:fs/promises");
  const allowed = new Set(["action.json", "handler.json", "plan.json", "test.json", "verification.json", "README.md"]);
  for (const file of bundleFiles) {
    if (!allowed.has(file.path)) continue;
    const abs = path.join(dir, file.path);
    if (file.path.endsWith(".json")) {
      await writeJson(abs, JSON.parse(file.contents));
    } else {
      await writeFile(abs, file.contents, "utf8");
    }
  }

  const handlerSpec = parseHandlerSpec(bundleFiles);
  if (handlerSpec) {
    await writeJson(path.join(dir, "install.json"), {
      actionId: manifest.id,
      version: manifest.version,
      specVersion: handlerSpec.specVersion,
      interpreter: handlerSpec.interpreter,
      hub: "local",
      installedAt: new Date().toISOString(),
    });
  }

  const installed = handlerSpec
    ? await installHandlerFromDir(manifest.id, dir)
    : { installed: false as const };

  const entry: LocalHubEntry = {
    actionId: manifest.id,
    version: manifest.version,
    source,
    path: dir,
    updatedAt: new Date().toISOString(),
    manifest,
    deployment: "published",
    runtimeHandlerInstalled: installed.installed,
    interpreter: installed.interpreter,
  };
  await writeEntry(entry);
  return entry;
}

export async function setLocalHubDeployment(actionId: string, deployment: LocalHubDeployment): Promise<LocalHubEntry> {
  const entry = await getLocalHubEntry(actionId);
  if (!entry) throw new Error("Local Hub에 없는 Action입니다.");
  entry.deployment = deployment;
  entry.updatedAt = new Date().toISOString();
  if (deployment !== "published") {
    unregisterActionHandler(actionId);
    entry.runtimeHandlerInstalled = false;
  } else if (needsReleaseHandler(entry.manifest)) {
    const installed = await installHandlerFromDir(actionId, entry.path);
    entry.runtimeHandlerInstalled = installed.installed;
    entry.interpreter = installed.interpreter;
  }
  await writeEntry(entry);
  return entry;
}

export async function removeLocalHubAction(actionId: string): Promise<void> {
  unregisterActionHandler(actionId);
  await removeDir(entryDir(actionId));
}

/** Import Cloud Manifest (+ package handler when present) into Local Hub. */
export async function importCloudActionToLocal(manifest: ActionManifest): Promise<LocalHubEntry> {
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));

  if (!needsReleaseHandler(parsed.manifest)) {
    return putLocalHubAction(parsed.manifest, "imported_cloud");
  }

  const cloudInstall = await readJson<HubHandlerSpec & { interpreter?: string }>(
    path.join(platformRoot(), "packages", safeSegment(parsed.manifest.id), safeSegment(parsed.manifest.version), "install.json"),
  );
  if (!cloudInstall?.interpreter || !isAllowedInterpreter(cloudInstall.interpreter)) {
    throw new Error(
      `Cannot import invoke_registered ${parsed.manifest.id} without Cloud package install.json (allowlisted interpreter)`,
    );
  }

  return publishLocalHubReleasePackage({
    manifest: parsed.manifest,
    source: "imported_cloud",
    release: { id: "import_cloud", verified: true, readyToPublish: true },
    bundleFiles: [
      { path: "action.json", contents: JSON.stringify(parsed.manifest, null, 2) },
      {
        path: "handler.json",
        contents: JSON.stringify({
          specVersion: "1",
          interpreter: cloudInstall.interpreter,
        }),
      },
    ],
  });
}

/** Re-register Local Hub handlers after process restart. */
export async function hydrateLocalHubHandlers(): Promise<string[]> {
  const hydrated: string[] = [];
  for (const entry of await listLocalHubActions()) {
    if (entry.deployment !== "published") continue;
    if (!needsReleaseHandler(entry.manifest)) continue;
    if (getActionHandler(entry.actionId)) {
      hydrated.push(entry.actionId);
      continue;
    }
    const installed = await installHandlerFromDir(entry.actionId, entry.path);
    if (installed.installed) hydrated.push(entry.actionId);
  }
  return hydrated;
}
