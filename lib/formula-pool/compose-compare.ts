import { newId } from "@/lib/action-platform/store";
import type { Phase, ProductAgentRun } from "@/lib/action-platform/types";
import { evaluateFormula } from "@/lib/formula-pool/evaluate";
import { buildCompareWorkbook, type CompareRow } from "@/lib/formula-pool/compare-excel";
import { resolveEntitiesFromUtterance } from "@/lib/formula-pool/discover-entities";
import {
  composeArtifactPath,
  writeComposeArtifact,
  writeFormulaEvidence,
  type FormulaEvidenceRecord,
} from "@/lib/formula-pool/evidence";
import {
  defaultCompareAsOf,
  defaultComparePeriod,
  discoverCompareMetrics,
  formulaIdForMetric,
  wantsFinancialCompareExcel,
  type CompareMetricKey,
} from "@/lib/formula-pool/intent";
import { searchResources } from "@/lib/resource-pools/catalog";
import { evaluateAst } from "@/lib/formula-pool/evaluate-ast";
import { getBuiltinFormula } from "@/lib/formula-pool/builtins";
import { getCanonicalFact } from "@/lib/data-pool/store";

export type ComposeCompareResult = {
  handled: boolean;
  run?: ProductAgentRun;
};

function metricResultKey(metric: CompareMetricKey): keyof CompareRow {
  switch (metric) {
    case "operating_margin":
      return "operatingMargin";
    case "per":
      return "per";
    case "roe":
      return "roe";
  }
}

async function verifyFormulaResult(
  metric: CompareMetricKey,
  primary: Awaited<ReturnType<typeof evaluateFormula>>,
): Promise<FormulaEvidenceRecord["checks"]> {
  const checks: FormulaEvidenceRecord["checks"] = [];
  checks.push({
    rule: "finite_output",
    passed: Number.isFinite(primary.value),
    detail: `value=${primary.value}`,
  });

  const formula = getBuiltinFormula(primary.formulaId, primary.formulaVersion);
  const slotFactIds = formula
    ? Object.fromEntries(formula.slots.map((slot, index) => [slot.name, primary.inputFactIds[index]!]))
    : {};

  const shadow = await evaluateFormula({
    formulaId: primary.formulaId,
    version: primary.formulaVersion,
    entityId: primary.entityId,
    period: primary.period,
    asOf: metric === "per" ? primary.effectiveAt : undefined,
    slotFactIds,
    persist: false,
  });
  checks.push({
    rule: "deterministic_re_eval",
    passed: shadow.value === primary.value,
    detail: `primary=${primary.value} shadow=${shadow.value}`,
  });

  if (formula) {
    const slotValues: Record<string, number> = {};
    for (const slot of formula.slots) {
      const factId = slotFactIds[slot.name];
      if (!factId) continue;
      const fact = await getCanonicalFact(factId);
      if (fact) slotValues[slot.name] = fact.value;
    }
    const astValue = evaluateAst(formula.ast, slotValues);
    checks.push({
      rule: "expression_ast",
      passed: astValue === primary.value,
      detail: `${formula.expression} → ${astValue}`,
    });
  }

  return checks;
}

/** Formula Pool v1.0 — multi-entity compare + Excel + Evidence. */
export async function runFormulaComposeCompare(
  utterance: string,
  runId: string,
): Promise<ComposeCompareResult> {
  if (!wantsFinancialCompareExcel(utterance)) {
    return { handled: false };
  }

  const composeId = newId("compose");
  const phases: Phase[] = [];
  const metrics = discoverCompareMetrics(utterance);
  const period = defaultComparePeriod();
  const asOf = defaultCompareAsOf();

  const entities = await resolveEntitiesFromUtterance(utterance);
  phases.push({
    id: "intent",
    label: "목표 분석",
    status: "done",
    detail: `비교·엑셀 · entities=${entities.map((row) => row.name).join(", ") || "none"} · metrics=${metrics.join(",")}`,
  });

  if (entities.length < 2) {
    return {
      handled: true,
      run: {
        id: runId,
        utterance,
        status: "failed",
        dataMode: "live",
        phases: [
          ...phases,
          {
            id: "discover_entities",
            label: "엔티티 해석",
            status: "failed",
            detail: "비교하려면 Data Pool에 등록된 기업명이 2개 이상 필요합니다.",
          },
        ],
        plan: [],
        executions: [],
        artifacts: [],
        evidenceIds: [],
        resourceCompose: { composeId, formulaEvidenceIds: [] },
        message:
          "삼성전자·SK하이닉스처럼 Data Pool 엔티티가 요청에 포함되어야 합니다. (미등록 시 seed 또는 ingest 필요)",
      },
    };
  }

  const resourceHits = await searchResources(
    ["data", "finance", ...entities.flatMap((entity) => [entity.name, ...entity.aliases])].join(" "),
  );
  phases.push({
    id: "discover_resources",
    label: "Hub 리소스 검색",
    status: "done",
    detail: `formula=${metrics.map((m) => formulaIdForMetric(m)).join(", ")} · pool hits=${resourceHits
      .slice(0, 4)
      .map((row) => `${row.pool}@${row.version}`)
      .join(" · ")}`,
  });

  const evidenceRecords: FormulaEvidenceRecord[] = [];
  const compareRows: CompareRow[] = [];

  for (const entity of entities) {
    const row: CompareRow = {
      entityName: entity.name,
      entityId: entity.id,
      period,
      operatingMargin: null,
      per: null,
      roe: null,
    };

    for (const metric of metrics) {
      const formulaId = formulaIdForMetric(metric);
      try {
        const result = await evaluateFormula({
          formulaId,
          version: "1.0.0",
          entityId: entity.id,
          period,
          asOf: metric === "per" ? asOf : undefined,
          persist: true,
        });
        const checks = await verifyFormulaResult(metric, result);
        const evidence = await writeFormulaEvidence(composeId, entity.name, result, checks);
        evidenceRecords.push(evidence);
        const key = metricResultKey(metric);
        row[key] = result.value;
      } catch (error) {
        phases.push({
          id: "formula_pool",
          label: "Formula Pool",
          status: "failed",
          detail: `${entity.name} · ${formulaId}: ${error instanceof Error ? error.message : "error"}`,
        });
        return {
          handled: true,
          run: {
            id: runId,
            utterance,
            status: "failed",
            dataMode: "live",
            phases,
            plan: [],
            executions: [],
            artifacts: [],
            evidenceIds: evidenceRecords.map((row) => row.id),
            resourceCompose: { composeId, formulaEvidenceIds: evidenceRecords.map((row) => row.id) },
            message: error instanceof Error ? error.message : "formula evaluate failed",
          },
        };
      }
    }
    compareRows.push(row);
  }

  const allVerified = evidenceRecords.every((row) => row.verified);
  phases.push({
    id: "verify",
    label: "검증",
    status: allVerified ? "done" : "failed",
    detail: `evidence=${evidenceRecords.length} verified=${allVerified}`,
  });

  const xlsx = buildCompareWorkbook(compareRows, evidenceRecords);
  const fileName = `financial-compare-${composeId}.xlsx`;
  await writeComposeArtifact(composeId, xlsx, fileName);

  phases.push({
    id: "outcome",
    label: "결과",
    status: "done",
    detail: `entities=${compareRows.length} metrics=${metrics.length} bytes=${xlsx.length}`,
  });

  const summary = compareRows
    .map((row) => {
      const parts: string[] = [row.entityName];
      if (row.roe !== null) parts.push(`ROE=${formatPct(row.roe)}`);
      if (row.per !== null) parts.push(`PER=${row.per.toFixed(2)}`);
      if (row.operatingMargin !== null) parts.push(`영업이익률=${formatPct(row.operatingMargin)}`);
      return parts.join(" · ");
    })
    .join(" | ");

  return {
    handled: true,
    run: {
      id: runId,
      utterance,
      status: allVerified ? "succeeded" : "failed",
      dataMode: "live",
      phases,
      plan: metrics.map((metric) => ({
        actionId: formulaIdForMetric(metric),
        name: formulaIdForMetric(metric),
        reason: "Formula Pool v1.0 deterministic compose",
      })),
      executions: [],
      artifacts: [
        {
          executionId: composeId,
          fileName,
          href: `/api/platform/formula-compose/${composeId}/artifact`,
        },
      ],
      evidenceIds: evidenceRecords.map((row) => row.id),
      resourceCompose: {
        composeId,
        formulaEvidenceIds: evidenceRecords.map((row) => row.id),
        artifactPath: composeArtifactPath(composeId),
      },
      message: `${summary} · Evidence=${evidenceRecords.length} · 엑셀 생성 완료`,
    },
  };
}

function formatPct(ratio: number): string {
  return `${(ratio * 100).toFixed(2)}%`;
}

export async function tryFormulaComposeCompare(
  utterance: string,
  runId: string,
): Promise<ComposeCompareResult> {
  return runFormulaComposeCompare(utterance, runId);
}