/**
 * Trust ledger for acquired Actions — Hub publish ≠ auto trusted.
 */
import path from "node:path";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { ActionTrustLevel } from "@/lib/action-platform/capability-acquisition/types";

export type TrustRecord = {
  actionId: string;
  version: string;
  trustLevel: ActionTrustLevel;
  updatedAt: string;
  validationDetail: string;
  published: boolean;
};

function trustPath(actionId: string): string {
  return path.join(platformRoot(), "action-trust", safeSegment(actionId), "trust.json");
}

export async function getActionTrust(actionId: string): Promise<TrustRecord | null> {
  return readJson<TrustRecord>(trustPath(actionId));
}

export async function setActionTrust(record: TrustRecord): Promise<void> {
  await ensureDir(path.dirname(trustPath(record.actionId)));
  await writeJson(trustPath(record.actionId), record);
}

/** New version never inherits prior verified/trusted automatically. */
export function trustAfterVersionChange(
  previous: TrustRecord | null,
  nextVersion: string,
): ActionTrustLevel {
  if (!previous) return "draft";
  if (previous.version !== nextVersion) return "generated";
  return previous.trustLevel === "trusted" ? "verified" : previous.trustLevel;
}

export function canExecuteByTrust(
  trust: ActionTrustLevel,
  options: { allowUntrusted?: boolean; sandboxOnly?: boolean },
): { ok: boolean; mode: "trusted" | "sandbox" | "blocked"; detail: string } {
  if (trust === "blocked" || trust === "deprecated") {
    return { ok: false, mode: "blocked", detail: `trust=${trust}` };
  }
  if (trust === "trusted" || trust === "verified") {
    return { ok: true, mode: "trusted", detail: `trust=${trust}` };
  }
  if (options.sandboxOnly || trust === "tested" || trust === "generated" || trust === "draft") {
    if (options.allowUntrusted === true || options.sandboxOnly === true) {
      return { ok: true, mode: "sandbox", detail: `sandbox/approval execution trust=${trust}` };
    }
    return {
      ok: false,
      mode: "blocked",
      detail: `trust=${trust} — Hub 등록만으로 Trusted 아님. 승인/Sandbox 필요`,
    };
  }
  return { ok: false, mode: "blocked", detail: `trust=${trust}` };
}
