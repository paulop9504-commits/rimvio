import { evaluateFormula } from "@/lib/formula-pool/evaluate";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";
import type { OntologyAgentPlan, OntologyPlanEvidenceRecord, OntologyPlanStep } from "@/lib/ontology-pool/agent/types";
import { discoverActions, discoverDataForEntity, discoverFormulas } from "@/lib/ontology-pool/agent/resource-discovery";

export type ExecuteOptions = {
  utterance: string;
  allowActionExecute?: boolean;
};

export async function executeOntologyPlan(
  plan: OntologyAgentPlan,
  def: OntologyDefinition,
  options: ExecuteOptions,
): Promise<{
  steps: OntologyPlanStep[];
  dataFactIds: string[];
  formulaEvidenceIds: string[];
  missing: string[];
  verified: boolean;
  projection: OntologyPlanEvidenceRecord["projection"];
}> {
  const steps = structuredClone(plan.steps);
  const missing: string[] = [...plan.resolve.unmatchedTerms];
  const dataFactIds: string[] = [];
  const formulaEvidenceIds: string[] = [];
  let hasFacts = false;

  const setStep = (id: string, patch: Partial<OntologyPlanStep>) => {
    const step = steps.find((row) => row.id === id);
    if (step) Object.assign(step, patch);
  };

  for (const step of steps.filter((row) => row.kind === "data_discover")) {
    const entityId = step.entityIds?.[0];
    if (!entityId) continue;
    setStep(step.id, { status: "running" });
    const data = await discoverDataForEntity(def, entityId);
    data.facts.forEach((fact) => dataFactIds.push(fact.id));
    const miss = [...data.missing];
    if (data.facts.length === 0 && data.derived.length === 0) {
      miss.push(`no_verified_data:${data.entityRef}`);
    }
    missing.push(...miss);
    setStep(step.id, {
      status: miss.length > 0 && data.facts.length === 0 ? "failed" : "done",
      detail: `${step.detail} · facts=${data.facts.length} missing=${miss.join(",") || "none"}`,
      missing: miss,
    });
  }

  hasFacts = dataFactIds.length > 0;

  setStep("formula_discover", { status: "running" });
  const formulas = await discoverFormulas("delay margin utilization production");
  if (formulas.length === 0) {
    missing.push("formula_pool:none_matched");
    setStep("formula_discover", { status: "skipped", detail: "no formula resources found", missing: ["formula"] });
  } else {
    setStep("formula_discover", {
      status: "done",
      detail: `formulas=${formulas.map((row) => `${row.id}@${row.version}`).join(", ")}`,
    });
    if (formulas[0] && hasFacts) {
      try {
        const machineRef = `${def.id}:machine`;
        const result = await evaluateFormula({
          formulaId: formulas[0].id,
          version: formulas[0].version,
          entityId: machineRef,
          persist: false,
        });
        if (result.derivedFactId) formulaEvidenceIds.push(result.derivedFactId);
      } catch {
        missing.push("formula_execute:inputs_missing");
      }
    } else if (formulas[0]) {
      missing.push("formula_execute:skipped_no_data");
    }
  }

  setStep("action_discover", { status: "running" });
  const actions = await discoverActions(options.utterance, options.allowActionExecute === true);
  if (actions.blocked) missing.push(actions.blocked);
  setStep("action_discover", {
    status: actions.hits.length > 0 ? "done" : "skipped",
    detail: actions.hits.map((row) => row.actionId).join(", ") || "no actions",
    missing: actions.blocked ? [actions.blocked] : undefined,
  });

  setStep("verify", { status: "running" });
  const checks = [
    { rule: "ontology_traverse_non_empty", passed: plan.traverse.entityIds.length > 0, detail: "traverse" },
    { rule: "no_invented_entities", passed: plan.resolve.unmatchedTerms.length === 0, detail: "unmatched" },
    { rule: "data_or_explicit_missing", passed: hasFacts || missing.some((m) => m.startsWith("no_verified")), detail: "data" },
  ];
  const verified =
    checks.filter((check) => check.rule !== "data_or_explicit_missing").every((check) => check.passed) &&
    plan.resolve.unmatchedTerms.length === 0;
  setStep("verify", {
    status: verified ? "done" : "failed",
    detail: checks.map((c) => `${c.rule}=${c.passed}`).join(" "),
    checks,
  });

  const projection = buildProjection(plan, def, missing, hasFacts);

  setStep("project", { status: "done", detail: "projection ready" });

  return {
    steps,
    dataFactIds,
    formulaEvidenceIds,
    missing,
    verified,
    projection,
  };
}

function buildProjection(
  plan: OntologyAgentPlan,
  def: OntologyDefinition,
  missing: string[],
  hasFacts: boolean,
): OntologyPlanEvidenceRecord["projection"] {
  const labels = plan.traverse.entityIds.map(
    (id) => def.entities.find((e) => e.id === id)?.label ?? id,
  );
  const causeRelations = def.relations.filter(
    (rel) => plan.traverse.relationIds.includes(rel.id) && (rel.kind === "causes" || /지연/.test(rel.label)),
  );
  const causes = hasFacts
    ? causeRelations.map((rel) => `${rel.fromEntityId} → ${rel.label} → ${rel.toEntityId}`)
    : causeRelations.length > 0
      ? causeRelations.map(
          (rel) =>
            `relation ${rel.label} (${rel.fromEntityId}→${rel.toEntityId}) — no verified data to attribute cause`,
        )
      : ["no causal relations traversed in ontology"];
  if (!hasFacts && missing.length > 0) {
    causes.push(`missing: ${missing.slice(0, 5).join("; ")}`);
  }
  return {
    causes,
    impactedEntities: labels,
    dueRisk: missing.some((m) => m.includes("order") || m.includes("no_verified"))
      ? "납기 영향 — 검증된 주문/납기 데이터 없음"
      : hasFacts
        ? "납기 영향 — 추가 데이터로 정밀 산정 필요"
        : null,
    recommendedActions: ["검증된 설비 가동·고장 데이터 ingest", "Formula Pool에서 지연률 정의", "승인 후 Action 실행"],
  };
}