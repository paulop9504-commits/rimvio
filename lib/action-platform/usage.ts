import path from "node:path";
import { platformRoot, readJson, writeJson } from "@/lib/action-platform/store";
import type { UsageRecord } from "@/lib/action-platform/types";

function usageFile(): string {
  return path.join(platformRoot(), "usage-records.json");
}

export async function recordUsage(entry: UsageRecord): Promise<void> {
  const current = (await readJson<UsageRecord[]>(usageFile())) ?? [];
  current.push(entry);
  await writeJson(usageFile(), current);
}

export async function listUsage(): Promise<UsageRecord[]> {
  return (await readJson<UsageRecord[]>(usageFile())) ?? [];
}

export async function usageStats(actionId: string): Promise<{ runs: number; verified: number; successRate: number | null }> {
  const rows = (await listUsage()).filter((row) => row.actionId === actionId);
  const verified = rows.filter((row) => row.verified).length;
  return {
    runs: rows.length,
    verified,
    successRate: rows.length === 0 ? null : Math.round((verified / rows.length) * 1000) / 10,
  };
}

export async function creatorContributions(): Promise<
  Array<{ creatorId: string; verifiedCalls: number; failedCalls: number }>
> {
  const rows = await listUsage();
  const map = new Map<string, { creatorId: string; verifiedCalls: number; failedCalls: number }>();
  for (const row of rows) {
    const current = map.get(row.creatorId) ?? { creatorId: row.creatorId, verifiedCalls: 0, failedCalls: 0 };
    if (row.verified) current.verifiedCalls += row.units;
    else current.failedCalls += row.units;
    map.set(row.creatorId, current);
  }
  return [...map.values()];
}
