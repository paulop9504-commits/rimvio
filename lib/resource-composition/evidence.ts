import path from "node:path";
import { ensureDir, newId, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { hubPostgresAvailable } from "@/lib/hub-resource-db/sync";
import type { CompositionEvidenceRecord, CompositionPlan } from "@/lib/resource-composition/types";

function evidenceDir(): string {
  return path.join(platformRoot(), "composition-evidence");
}

export async function writeCompositionEvidence(
  record: Omit<CompositionEvidenceRecord, "id" | "createdAt" | "finishedAt"> & {
    createdAt?: string;
    finishedAt?: string;
  },
): Promise<CompositionEvidenceRecord> {
  const now = new Date().toISOString();
  const full: CompositionEvidenceRecord = {
    ...record,
    id: newId("cev"),
    createdAt: record.createdAt ?? now,
    finishedAt: record.finishedAt ?? now,
  };
  await ensureDir(evidenceDir());
  await writeJson(path.join(evidenceDir(), `${full.id}.json`), full);

  if (hubPostgresAvailable()) {
    const client = createServiceRoleClient();
    if (client) {
      await client.from("hub_composition_evidence").upsert({
        id: full.id,
        plan_id: full.planId,
        utterance: full.utterance.slice(0, 500),
        status: full.status,
        payload: full as unknown as Record<string, unknown>,
        created_at: full.createdAt,
        finished_at: full.finishedAt,
      });
    }
  }
  return full;
}

export async function readCompositionEvidence(id: string): Promise<CompositionEvidenceRecord | null> {
  return readJson(path.join(evidenceDir(), `${safeSegment(id)}.json`));
}

export function evidenceStubFromPlan(
  plan: CompositionPlan,
  status: CompositionEvidenceRecord["status"],
  validationErrors: string[],
): Omit<CompositionEvidenceRecord, "id" | "createdAt" | "finishedAt"> {
  return {
    planId: plan.planId,
    utterance: plan.utterance,
    status,
    validationErrors,
    stepResults: plan.steps.map((step) => ({
      stepId: step.stepId,
      resourceId: step.resourceId,
      status: status === "blocked" ? "blocked" : "skipped",
      executionId: null,
      evidenceId: null,
      failureReason: status === "blocked" ? validationErrors.join("; ") || "blocked" : null,
      usedAlternative: null,
    })),
    notes: plan.notes,
  };
}
