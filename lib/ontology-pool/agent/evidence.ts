import path from "node:path";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { newDataId } from "@/lib/data-pool/store";
import type { OntologyPlanEvidenceRecord } from "@/lib/ontology-pool/agent/types";

function evidenceDir(): string {
  return path.join(platformRoot(), "ontology-pool", "evidence");
}

export async function writeOntologyPlanEvidence(
  record: Omit<OntologyPlanEvidenceRecord, "id" | "createdAt">,
): Promise<OntologyPlanEvidenceRecord> {
  const full: OntologyPlanEvidenceRecord = {
    ...record,
    id: newDataId("oev"),
    createdAt: new Date().toISOString(),
  };
  await ensureDir(evidenceDir());
  await writeJson(path.join(evidenceDir(), `${full.id}.json`), full);
  return full;
}

export async function readOntologyPlanEvidence(id: string): Promise<OntologyPlanEvidenceRecord | null> {
  return readJson(path.join(evidenceDir(), `${safeSegment(id)}.json`));
}