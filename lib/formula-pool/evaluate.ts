import {
  appendHistory,
  getCanonicalFact,
  listCanonicalFacts,
  newDataId,
  putDerivedFact,
  putMetric,
} from "@/lib/data-pool/store";
import type { CanonicalFact } from "@/lib/data-pool/types";
import { evaluateAst } from "@/lib/formula-pool/evaluate-ast";
import { getBuiltinFormula } from "@/lib/formula-pool/builtins";
import type { FormulaEvaluateRequest, FormulaEvaluateResult, FormulaSlot } from "@/lib/formula-pool/types";
import { getResource, putResource } from "@/lib/resource-pools/catalog";

function pickFact(
  facts: CanonicalFact[],
  slot: FormulaSlot,
  period: string | null | undefined,
  asOf: string | undefined,
): CanonicalFact | null {
  const candidates = facts.filter((fact) => fact.metricId === slot.metricId);
  if (candidates.length === 0) return null;

  if (slot.valueKind === "period_fixed") {
    const matched = period
      ? candidates.filter((fact) => fact.period === period)
      : candidates.filter((fact) => fact.period);
    const pool = matched.length > 0 ? matched : candidates;
    return pool.sort((a, b) => (b.publishedAt ?? b.collectedAt).localeCompare(a.publishedAt ?? a.collectedAt))[0] ?? null;
  }

  // point_in_time — prefer effectiveAt <= asOf
  const withEffective = candidates.filter((fact) => fact.effectiveAt || fact.publishedAt);
  const filtered = asOf
    ? withEffective.filter((fact) => (fact.effectiveAt ?? fact.publishedAt)! <= asOf)
    : withEffective;
  const pool = filtered.length > 0 ? filtered : candidates;
  return pool.sort((a, b) =>
    (b.effectiveAt ?? b.publishedAt ?? b.collectedAt).localeCompare(
      a.effectiveAt ?? a.publishedAt ?? a.collectedAt,
    ),
  )[0] ?? null;
}

/**
 * Evaluate a Formula Pool definition against verified Data Pool facts.
 * Never invents missing inputs; never uses unverified observations.
 */
export async function evaluateFormula(request: FormulaEvaluateRequest): Promise<FormulaEvaluateResult> {
  const formula = getBuiltinFormula(request.formulaId, request.version);
  if (!formula) throw new Error(`formula not found: ${request.formulaId}@${request.version ?? "latest"}`);

  const facts = await listCanonicalFacts({ entityId: request.entityId });
  const slotValues: Record<string, number> = {};
  const inputFacts: CanonicalFact[] = [];

  for (const slot of formula.slots) {
    let fact: CanonicalFact | null = null;
    const explicitId = request.slotFactIds?.[slot.name];
    if (explicitId) {
      fact = await getCanonicalFact(explicitId);
      if (!fact) throw new Error(`slot fact missing: ${slot.name} → ${explicitId}`);
      if (fact.entityId !== request.entityId) throw new Error(`entity mismatch for slot ${slot.name}`);
      if (fact.metricId !== slot.metricId) throw new Error(`metric mismatch for slot ${slot.name}`);
      if (fact.verification !== "verified") throw new Error(`unverified fact blocked: ${explicitId}`);
    } else {
      fact = pickFact(facts, slot, request.period, request.asOf);
    }
    if (!fact) {
      if (slot.required) {
        throw new Error(
          `missing verified input for slot "${slot.name}" (metric=${slot.metricId}` +
            `${slot.valueKind === "point_in_time" ? "; provide asOf or price fact" : ""})`,
        );
      }
      continue;
    }
    if (slot.valueKind === "point_in_time" && !request.asOf && !request.slotFactIds?.[slot.name]) {
      throw new Error(`point_in_time slot "${slot.name}" requires asOf or explicit fact id`);
    }
    slotValues[slot.name] = fact.value;
    inputFacts.push(fact);
  }

  const value = evaluateAst(formula.ast, slotValues);
  if (!Number.isFinite(value)) throw new Error("formula produced non-finite value");

  const effectiveAt =
    request.asOf ??
    inputFacts.find((fact) => fact.effectiveAt)?.effectiveAt ??
    inputFacts[0]?.publishedAt ??
    new Date().toISOString();

  let derivedFactId: string | null = null;
  if (request.persist !== false) {
    await putMetric({
      id: formula.outputMetricId,
      name: formula.outputMetricId,
      description: `Derived via ${formula.id}@${formula.version}`,
      unit: formula.outputUnit,
      valueKind: formula.slots.some((slot) => slot.valueKind === "point_in_time")
        ? "point_in_time"
        : "period_fixed",
      createdAt: new Date().toISOString(),
    });

    const derived = {
      id: newDataId("drv"),
      entityId: request.entityId,
      metricId: formula.outputMetricId,
      value,
      unit: formula.outputUnit,
      effectiveAt,
      formulaId: `${formula.id}@${formula.version}`,
      formula: formula.expression,
      inputFactIds: inputFacts.map((fact) => fact.id),
      inputVersions: inputFacts.map((fact) => fact.version),
      version: formula.version,
      createdAt: new Date().toISOString(),
    };
    await putDerivedFact(derived);
    derivedFactId = derived.id;
    await appendHistory({
      id: newDataId("hist"),
      at: derived.createdAt,
      kind: "derive",
      refType: "derived_fact",
      refId: derived.id,
      detail: `${formula.id}@${formula.version} → ${value} ${formula.outputUnit}`,
    });

    const existing = await getResource("formula", formula.id, formula.version);
    await putResource({
      id: formula.id,
      version: formula.version,
      pool: "formula",
      name: formula.name,
      description: formula.description,
      purpose: formula.purpose,
      category: "Finance",
      creatorId: formula.creatorId,
      providerId: formula.providerId,
      license: formula.license,
      verificationStatus: formula.verificationStatus,
      permissions: ["formula.run"],
      compatibility: formula.compatibility,
      usageCount: (existing?.usageCount ?? 0) + 1,
      updatedAt: new Date().toISOString(),
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(
          formula.slots.map((slot) => [slot.name, { type: "string", description: slot.metricId }]),
        ),
      },
      outputSchema: {
        type: "object",
        properties: {
          value: { type: "number" },
          unit: { type: "string" },
          metricId: { type: "string" },
        },
      },
    });
  }

  return {
    formulaId: formula.id,
    formulaVersion: formula.version,
    expression: formula.expression,
    outputMetricId: formula.outputMetricId,
    value,
    unit: formula.outputUnit,
    entityId: request.entityId,
    period: request.period ?? inputFacts.find((fact) => fact.period)?.period ?? null,
    effectiveAt,
    inputFactIds: inputFacts.map((fact) => fact.id),
    inputVersions: inputFacts.map((fact) => fact.version),
    derivedFactId,
  };
}
