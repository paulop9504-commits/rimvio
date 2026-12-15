import path from "node:path";
import { publishAction } from "@/lib/action-platform/registry";
import {
  createInterpreterHandler,
  isAllowedInterpreter,
} from "@/lib/action-platform/release-interpreters";
import {
  getActionHandler,
  registerActionHandler,
  unregisterActionHandler,
} from "@/lib/action-platform/runtime-handlers";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { ActionManifest, ReleasePackage } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { packageFileRejected } from "@/lib/action-platform/action-package";

export type HubHandlerSpec = {
  specVersion: "1";
  interpreter: string;
};

export type PublishReleaseInput = {
  manifest: ActionManifest;
  release: ReleasePackage;
  /** Snapshot copied into Hub package store (action.json, handler.json, …). */
  bundleFiles: Array<{ path: string; contents: string }>;
};

function packageDir(actionId: string, version: string): string {
  return path.join(platformRoot(), "packages", safeSegment(actionId), safeSegment(version));
}

function needsReleaseHandler(manifest: ActionManifest): boolean {
  return manifest.steps.some((step) => step.type === "invoke_registered");
}

export function parseHandlerSpec(files: Array<{ path: string; contents: string }>): HubHandlerSpec | null {
  const raw = files.find((file) => file.path === "handler.json")?.contents;
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as HubHandlerSpec;
    if (value.specVersion !== "1" || typeof value.interpreter !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

export async function validateReleaseBundle(
  manifest: ActionManifest,
  bundleFiles: Array<{ path: string; contents: string }>,
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const errors: string[] = [];
  for (const file of bundleFiles) {
    const rejected = packageFileRejected(file.path, file.contents);
    if (rejected) errors.push(rejected);
  }
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) errors.push(...parsed.errors);
  errors.push(...guidelineIssues(manifest));
  const actionJson = bundleFiles.find((file) => file.path === "action.json");
  if (!actionJson) errors.push("release bundle missing action.json");
  if (needsReleaseHandler(manifest)) {
    const spec = parseHandlerSpec(bundleFiles);
    if (!spec) errors.push("invoke_registered requires handler.json { specVersion, interpreter }");
    else if (!isAllowedInterpreter(spec.interpreter)) {
      errors.push(`interpreter not allowlisted: ${spec.interpreter}`);
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}

/** Install Runtime handler from Hub package (allowlisted interpreters only — no arbitrary eval). */
export async function installReleasePackageRuntime(actionId: string, version: string): Promise<void> {
  const install = await readJson<HubHandlerSpec & { actionId: string; version: string }>(
    path.join(packageDir(actionId, version), "install.json"),
  );
  if (!install?.interpreter) {
    if (needsReleaseHandler(await readPackageManifest(actionId, version))) {
      throw new Error(`package install metadata missing for ${actionId}@${version}`);
    }
    return;
  }
  if (!isAllowedInterpreter(install.interpreter)) {
    throw new Error(`blocked interpreter ${install.interpreter}`);
  }
  registerActionHandler(actionId, createInterpreterHandler(install.interpreter));
}

export async function uninstallReleasePackageRuntime(actionId: string): Promise<void> {
  unregisterActionHandler(actionId);
}

async function readPackageManifest(actionId: string, version: string): Promise<ActionManifest> {
  const manifest = await readJson<ActionManifest>(path.join(packageDir(actionId, version), "action.json"));
  if (!manifest) throw new Error("package manifest missing");
  return manifest;
}

/** Hub Publish: Manifest + Release snapshot + Runtime install. */
export async function publishReleasePackage(input: PublishReleaseInput): Promise<void> {
  const { manifest, release, bundleFiles } = input;
  const gate = await validateReleaseBundle(manifest, bundleFiles);
  if (!gate.ok) throw new Error(gate.errors.join("; "));
  if (!release.readyToPublish || !release.verified) {
    throw new Error("Release Package is not verified / readyToPublish");
  }

  const dir = packageDir(manifest.id, manifest.version);
  await ensureDir(dir);
  const allowed = new Set([
    "action.json",
    "handler.json",
    "plan.json",
    "test.json",
    "verification.json",
    "README.md",
  ]);
  const { writeFile } = await import("node:fs/promises");
  for (const file of bundleFiles) {
    if (!allowed.has(file.path)) continue;
    const abs = path.join(dir, file.path);
    await ensureDir(path.dirname(abs));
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
      installedAt: new Date().toISOString(),
    });
  }

  await writeJson(path.join(dir, "release-meta.json"), {
    releaseId: release.id,
    projectId: release.projectId,
    executionId: release.executionId,
    files: bundleFiles.map((file) => file.path),
    publishedAt: new Date().toISOString(),
  });

  await publishAction(manifest);
  if (handlerSpec) {
    await installReleasePackageRuntime(manifest.id, manifest.version);
  }
}

/** Re-register handlers for published invoke_registered Actions (e.g. after process restart). */
export async function hydratePublishedReleaseHandlers(): Promise<string[]> {
  const { listPublishedActions } = await import("@/lib/action-platform/registry");
  const hydrated: string[] = [];
  const published = await listPublishedActions();
  for (const action of published) {
    if (!needsReleaseHandler(action)) continue;
    const deployment = await readJson<{ status: string }>(
      path.join(platformRoot(), "registry", safeSegment(action.id), "deployment.json"),
    );
    if (deployment?.status !== "published") continue;
    if (getActionHandler(action.id)) {
      hydrated.push(action.id);
      continue;
    }
    const dir = packageDir(action.id, action.version);
    const install = await readJson<{ interpreter?: string }>(path.join(dir, "install.json"));
    if (install?.interpreter && isAllowedInterpreter(install.interpreter)) {
      registerActionHandler(action.id, createInterpreterHandler(install.interpreter));
      hydrated.push(action.id);
    }
  }
  return hydrated;
}