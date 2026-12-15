/**
 * File checkpoint for workflow resume — Local Hub persistence, not a new DB.
 * Writes are atomic. Large outputs live beside the checkpoint, not inside it.
 */
import { createHash } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { WorkflowCheckpoint } from "@/lib/resource-composition/workflow-contract";
import type { CompositionPlan } from "@/lib/resource-composition/types";

function checkpointPath(workflowId: string): string {
  return path.join(platformRoot(), "workflows", `${safeSegment(workflowId)}.json`);
}

function outputDir(workflowId: string): string {
  return path.join(platformRoot(), "workflows", safeSegment(workflowId), "outputs");
}

export function assertWorkflowId(workflowId: string): string {
  if (!/^wf_[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(workflowId)) {
    throw new Error("invalid workflow id");
  }
  if (workflowId.includes("..")) throw new Error("invalid workflow id");
  return workflowId;
}

export function validateCheckpointShape(value: unknown): value is WorkflowCheckpoint {
  if (!value || typeof value !== "object") return false;
  const row = value as WorkflowCheckpoint;
  return (
    typeof row.workflowId === "string" &&
    row.workflowId.startsWith("wf_") &&
    typeof row.planId === "string" &&
    Array.isArray(row.nodes) &&
    typeof row.status === "string"
  );
}

export async function saveWorkflowCheckpoint(cp: WorkflowCheckpoint): Promise<void> {
  assertWorkflowId(cp.workflowId);
  if (!validateCheckpointShape(cp)) throw new Error("checkpoint shape rejected");
  cp.updatedAt = new Date().toISOString();
  const dest = checkpointPath(cp.workflowId);
  const tmp = `${dest}.tmp`;
  await ensureDir(path.dirname(dest));
  await writeJson(tmp, cp);
  const bak = `${dest}.bak`;
  await rm(bak, { force: true });
  try {
    await rename(dest, bak);
  } catch {
    // first checkpoint
  }
  await rename(tmp, dest);
  await rm(bak, { force: true });
}

function planPath(workflowId: string): string {
  return path.join(platformRoot(), "workflows", `${safeSegment(workflowId)}.plan.json`);
}

export async function saveWorkflowPlan(workflowId: string, plan: CompositionPlan): Promise<void> {
  assertWorkflowId(workflowId);
  const dest = planPath(workflowId);
  await ensureDir(path.dirname(dest));
  await writeJson(dest, plan);
}

export async function loadWorkflowPlan(workflowId: string): Promise<CompositionPlan | null> {
  try {
    assertWorkflowId(workflowId);
  } catch {
    return null;
  }
  const plan = await readJson<CompositionPlan>(planPath(workflowId));
  if (!plan || typeof plan.planId !== "string" || !Array.isArray(plan.steps)) return null;
  return plan;
}

export async function listWorkflowCheckpoints(): Promise<string[]> {
  const dir = path.join(platformRoot(), "workflows");
  try {
    const { readdir } = await import("node:fs/promises");
    const names = await readdir(dir);
    return names.filter(
      (name) =>
        name.endsWith(".json") &&
        !name.endsWith(".plan.json") &&
        !name.includes(".control.") &&
        !name.endsWith(".tmp") &&
        !name.endsWith(".bak"),
    ).map((name) => name.replace(/\.json$/, ""));
  } catch {
    return [];
  }
}

export async function loadWorkflowCheckpoint(workflowId: string): Promise<WorkflowCheckpoint | null> {
  try {
    assertWorkflowId(workflowId);
  } catch {
    return null;
  }
  const raw = await readJson<unknown>(checkpointPath(workflowId));
  const chosen = validateCheckpointShape(raw) && raw.workflowId === workflowId
    ? raw
    : await readJson<unknown>(`${checkpointPath(workflowId)}.bak`);
  if (!validateCheckpointShape(chosen) || chosen.workflowId !== workflowId) return null;
  return chosen;
}

  const SECRET_KEY = /password|passwd|secret|api[_-]?key|token|authorization|credential|private[_-]?key/i;

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? "[redacted]" : redactValue(entry);
    }
    return out;
  }
  return value;
}

export async function storeDurableOutput(
  workflowId: string,
  stepId: string,
  output: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  assertWorkflowId(workflowId);
  const safeOutput = redactValue(output) as Record<string, unknown>;
  const ref: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(safeOutput)) {
    if (typeof value === "string" && value.length <= 240) {
      ref[key] = value;
      continue;
    }
    if (typeof value === "number" || typeof value === "boolean" || value == null) {
      ref[key] = value;
      continue;
    }
    const body = JSON.stringify(value);
    const sha256 = createHash("sha256").update(body).digest("hex");
    const fileName = `${safeSegment(stepId)}-${safeSegment(key)}.json`;
    const dir = outputDir(workflowId);
    await ensureDir(dir);
    await writeJson(path.join(dir, fileName), { sha256, value });
    ref[key] = {
      storageType: "durable",
      relativePath: fileName,
      sha256,
      sizeBytes: Buffer.byteLength(body),
    };
  }
  return ref;
}

export async function resolveDurableOutput(
  workflowId: string,
  outputRef: Record<string, unknown>,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; reason: "artifact_missing" | "artifact_corrupted" }> {
  const value: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(outputRef)) {
    if (
      entry &&
      typeof entry === "object" &&
      (entry as { storageType?: string }).storageType === "durable"
    ) {
      const row = entry as { relativePath?: string; sha256?: string };
      if (!row.relativePath || row.relativePath.includes("..")) {
        return { ok: false, reason: "artifact_missing" };
      }
      const file = path.join(outputDir(workflowId), row.relativePath);
      const stored = await readJson<{ sha256?: string; value?: unknown }>(file);
      if (!stored || typeof stored.sha256 !== "string") return { ok: false, reason: "artifact_missing" };
      const actual = createHash("sha256").update(JSON.stringify(stored.value)).digest("hex");
      if (actual !== stored.sha256 || actual !== row.sha256) return { ok: false, reason: "artifact_corrupted" };
      value[key] = stored.value;
      continue;
    }
    value[key] = entry;
  }
  return { ok: true, value };
}

export type WorkflowControlCommand = "pause" | "cancel";

function controlPath(workflowId: string): string {
  return path.join(platformRoot(), "workflows", `${safeSegment(workflowId)}.control.json`);
}

export async function readWorkflowControl(
  workflowId: string,
): Promise<{ command: WorkflowControlCommand; at: string } | null> {
  try {
    assertWorkflowId(workflowId);
  } catch {
    return null;
  }
  return readJson(controlPath(workflowId));
}

export async function writeWorkflowControl(
  workflowId: string,
  command: WorkflowControlCommand | null,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    assertWorkflowId(workflowId);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "invalid workflow id" };
  }
  const dest = controlPath(workflowId);
  if (command === null) {
    const { rm } = await import("node:fs/promises");
    await rm(dest, { force: true });
    return { ok: true };
  }
  await ensureDir(path.dirname(dest));
  await writeJson(dest, { command, at: new Date().toISOString() });
  return { ok: true };
}
