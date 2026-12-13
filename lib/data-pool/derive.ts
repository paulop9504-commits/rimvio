import { evaluateFormula } from "@/lib/formula-pool/evaluate";
import type { CanonicalFact, DerivedFact } from "@/lib/data-pool/types";
import { getCanonicalFact } from "@/lib/data-pool/store";

export type DeriveOperatingMarginInput = {
  entityId: string;
  revenueFactId: string;
  operatingIncomeFactId: string;
  effectiveAt?: string;
};

/** @deprecated Prefer Formula Pool `finance.operating-margin` via evaluateFormula. */
export async function deriveOperatingMargin(input: DeriveOperatingMarginInput): Promise<DerivedFact> {
  const result = await evaluateFormula({
    formulaId: "finance.operating-margin",
    version: "1.0.0",
    entityId: input.entityId,
    slotFactIds: {
      revenue: input.revenueFactId,
      operating_income: input.operatingIncomeFactId,
    },
    asOf: input.effectiveAt,
    persist: true,
  });
  const derivedId = result.derivedFactId;
  if (!derivedId) throw new Error("formula did not persist derived fact");
  return {
    id: derivedId,
    entityId: result.entityId,
    metricId: result.outputMetricId,
    value: result.value,
    unit: result.unit,
    effectiveAt: result.effectiveAt,
    formulaId: `${result.formulaId}@${result.formulaVersion}`,
    formula: result.expression,
    inputFactIds: result.inputFactIds,
    inputVersions: result.inputVersions,
    version: result.formulaVersion,
    createdAt: new Date().toISOString(),
  };
}

export function assertCanonicalOnly(facts: CanonicalFact[]): void {
  for (const fact of facts) {
    if (fact.verification !== "verified") {
      throw new Error(`non-verified fact leaked into derive: ${fact.id}`);
    }
  }
}

export async function assertFactsExist(ids: string[]): Promise<CanonicalFact[]> {
  const out: CanonicalFact[] = [];
  for (const id of ids) {
    const fact = await getCanonicalFact(id);
    if (!fact) throw new Error(`canonical fact missing: ${id}`);
    out.push(fact);
  }
  assertCanonicalOnly(out);
  return out;
}
