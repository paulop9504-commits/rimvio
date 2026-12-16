import { readdir } from "node:fs/promises";
import path from "node:path";
import type { GovernanceRecord } from "@/lib/action-platform/action-trust/types";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";

function root(): string {
  return path.join(platformRoot(), "action-trust");
}

function recordPath(actionId: string, version: string): string {
  return path.join(root(), safeSegment(actionId), `${safeSegment(version)}.json`);
}

export async function saveGovernanceRecord(record: GovernanceRecord): Promise<void> {
  record.updatedAt = new Date().toISOString();
  await ensureDir(path.dirname(recordPath(record.actionId, record.version)));
  await writeJson(recordPath(record.actionId, record.version), record);
  await dualWriteGovernance(record).catch(() => undefined);
}

export async function loadGovernanceRecord(
  actionId: string,
  version: string,
): Promise<GovernanceRecord | null> {
  return readJson<GovernanceRecord>(recordPath(actionId, version));
}

export async function listGovernanceForAction(actionId: string): Promise<GovernanceRecord[]> {
  const dir = path.join(root(), safeSegment(actionId));
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: GovernanceRecord[] = [];
  for (const name of names) {
    const record = await readJson<GovernanceRecord>(path.join(dir, name));
    if (record) out.push(record);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function clearActionTrustForTests(): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(root(), { recursive: true, force: true });
}

/** Best-effort mirror to Supabase `action_governance` (085). Service role only; file store is SSOT. */
async function dualWriteGovernance(record: GovernanceRecord): Promise<void> {
  const admin = createServiceRoleClient();
  if (!admin) return;
  await admin.from("action_governance" as never).upsert({
    action_id: record.actionId,
    version: record.version,
    state: record.state,
    security_verdict: record.security?.verdict ?? null,
    blocks_distribution: record.security?.blocksDistribution ?? false,
    trust_score: record.trust?.score ?? null,
    identity: record.identity,
    provenance: record.provenance,
    security: record.security,
    trust: record.trust,
    analytics: record.analytics,
    incidents: record.incidents,
    state_history: record.stateHistory,
    updated_at: record.updatedAt,
  } as never);
}