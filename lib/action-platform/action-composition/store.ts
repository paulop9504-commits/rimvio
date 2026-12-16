import { readdir } from "node:fs/promises";
import path from "node:path";
import type { CompositionRun } from "@/lib/action-platform/action-composition/types";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";

function root(): string {
  return path.join(platformRoot(), "composition-runs");
}

function runPath(id: string): string {
  return path.join(root(), `${safeSegment(id)}.json`);
}

/** File store is the offline SSOT; Supabase `studio_composition_runs` is a best-effort dual-write. */
export async function saveCompositionRun(run: CompositionRun): Promise<void> {
  run.updatedAt = new Date().toISOString();
  await ensureDir(root());
  await writeJson(runPath(run.id), run);
  await dualWrite(run).catch(() => undefined);
}

export async function loadCompositionRun(id: string): Promise<CompositionRun | null> {
  return readJson<CompositionRun>(runPath(id));
}

export async function listCompositionRunsForProject(projectId: string): Promise<CompositionRun[]> {
  let names: string[] = [];
  try {
    names = await readdir(root());
  } catch {
    return [];
  }
  const out: CompositionRun[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const run = await readJson<CompositionRun>(path.join(root(), name));
    if (run?.projectId === projectId) out.push(run);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function clearCompositionRunsForTests(): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(root(), { recursive: true, force: true });
}

async function dualWrite(run: CompositionRun): Promise<void> {
  const admin = createServiceRoleClient();
  if (!admin) return;
  await admin.from("studio_composition_runs" as never).upsert({
    id: run.id,
    project_id: run.projectId,
    user_id: run.userId ?? null,
    goal: run.goal,
    status: run.status,
    understanding: run.understanding,
    ranked: run.ranked,
    plan: run.plan,
    step_results: run.stepResults,
    replan_log: run.replanLog,
    final_verification: run.finalVerification,
    approval: run.approval ?? null,
    message: run.message,
    created_at: run.createdAt,
    updated_at: run.updatedAt,
  } as never);
}
