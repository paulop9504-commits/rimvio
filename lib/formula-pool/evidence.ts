import path from "node:path";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { newDataId } from "@/lib/data-pool/store";
import type { FormulaEvaluateResult } from "@/lib/formula-pool/types";

export type FormulaEvidenceRecord = {
  id: string;
  composeId: string;
  createdAt: string;
  verified: boolean;
  entityId: string;
  entityName: string;
  formulaId: string;
  formulaVersion: string;
  expression: string;
  outputMetricId: string;
  value: number;
  unit: string;
  period: string | null;
  effectiveAt: string;
  inputFactIds: string[];
  inputVersions: string[];
  derivedFactId: string | null;
  checks: Array<{ rule: string; passed: boolean; detail: string }>;
};

function evidenceDir(): string {
  return path.join(platformRoot(), "formula-pool", "evidence");
}

export async function writeFormulaEvidence(
  composeId: string,
  entityName: string,
  result: FormulaEvaluateResult,
  checks: FormulaEvidenceRecord["checks"],
): Promise<FormulaEvidenceRecord> {
  const record: FormulaEvidenceRecord = {
    id: newDataId("fev"),
    composeId,
    createdAt: new Date().toISOString(),
    verified: checks.every((check) => check.passed),
    entityId: result.entityId,
    entityName,
    formulaId: result.formulaId,
    formulaVersion: result.formulaVersion,
    expression: result.expression,
    outputMetricId: result.outputMetricId,
    value: result.value,
    unit: result.unit,
    period: result.period,
    effectiveAt: result.effectiveAt,
    inputFactIds: result.inputFactIds,
    inputVersions: result.inputVersions,
    derivedFactId: result.derivedFactId,
    checks,
  };
  await writeJson(path.join(evidenceDir(), `${record.id}.json`), record);
  return record;
}

export async function readFormulaEvidence(id: string): Promise<FormulaEvidenceRecord | null> {
  return readJson(path.join(evidenceDir(), `${safeSegment(id)}.json`));
}

export async function writeComposeArtifact(composeId: string, bytes: Buffer, fileName: string): Promise<string> {
  const dir = path.join(platformRoot(), "formula-pool", "artifacts");
  await ensureDir(dir);
  const abs = path.join(dir, `${safeSegment(composeId)}.xlsx`);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(abs, bytes);
  await writeJson(path.join(dir, `${safeSegment(composeId)}.meta.json`), {
    composeId,
    fileName,
    byteLength: bytes.length,
    at: new Date().toISOString(),
  });
  return abs;
}

export function composeArtifactPath(composeId: string): string {
  return path.join(platformRoot(), "formula-pool", "artifacts", `${safeSegment(composeId)}.xlsx`);
}