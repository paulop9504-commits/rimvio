import { findEntityByNameOrAlias, listCanonicalFacts, listDerivedFacts } from "@/lib/data-pool/store";
import type { FactQuery, FactQueryResult } from "@/lib/data-pool/types";

/**
 * Data Access API — Agent / Actions call this instead of asking the LLM for numbers.
 * Default: verified canonical only.
 */
export async function queryFacts(query: FactQuery): Promise<FactQueryResult> {
  const requireVerified = query.requireVerified !== false;
  if (!requireVerified) {
    // Explicit opt-in only — still do not invent; returns empty for unverified path in MVP
    return { facts: [], derived: [], missing: ["requireVerified=false not supported for fact delivery"], citations: [] };
  }

  let entityId = query.entityId;
  if (!entityId && query.entityName) {
    const entity = await findEntityByNameOrAlias(query.entityName);
    entityId = entity?.id;
  }

  const metricIds = query.metricIds ?? [];
  const missing: string[] = [];
  if (!entityId) {
    return {
      facts: [],
      derived: [],
      missing: metricIds.length > 0 ? metricIds.map((id) => `entity+${id}`) : ["entity"],
      citations: [],
    };
  }

  const facts = await listCanonicalFacts({
    entityId,
    metricIds: metricIds.length > 0 ? metricIds : undefined,
    period: query.period,
  });

  // Point-in-time filter via asOf / effectiveAt when present
  const filtered = query.asOf
    ? facts.filter((fact) => {
        if (fact.effectiveAt) return fact.effectiveAt <= query.asOf!;
        if (fact.publishedAt) return fact.publishedAt <= query.asOf!;
        return true;
      })
    : facts;

  const derived = await listDerivedFacts({
    entityId,
    metricIds: metricIds.length > 0 ? metricIds : undefined,
  });

  if (metricIds.length > 0) {
    for (const metricId of metricIds) {
      const inFacts = filtered.some((fact) => fact.metricId === metricId);
      const inDerived = derived.some((fact) => fact.metricId === metricId);
      if (!inFacts && !inDerived) missing.push(metricId);
    }
  }

  return {
    facts: filtered,
    derived,
    missing,
    citations: filtered.map((fact) => ({
      factId: fact.id,
      sourceId: fact.sourceId,
      version: fact.version,
    })),
  };
}

/** Heuristic: financial NL that should hit Data Pool before LLM essay. */
export function utteranceNeedsDataPool(utterance: string): boolean {
  return /재무|매출|영업이익|per|roe|부채비율|성장률|실적|분기/i.test(utterance);
}

export function extractEntityHint(utterance: string): string | null {
  if (/삼성전자|samsung\s*electronics|005930/i.test(utterance)) return "삼성전자";
  return null;
}

export function defaultMetricIdsForUtterance(utterance: string): string[] {
  const ids: string[] = [];
  if (/매출|revenue/i.test(utterance) || /재무/i.test(utterance)) ids.push("revenue");
  if (/영업이익|operating/i.test(utterance) || /재무/i.test(utterance)) ids.push("operating_income");
  if (/영업이익률|마진|margin/i.test(utterance) || /재무/i.test(utterance)) ids.push("operating_margin");
  if (/per/i.test(utterance)) ids.push("per");
  if (/roe/i.test(utterance)) ids.push("roe");
  return [...new Set(ids.length > 0 ? ids : ["revenue", "operating_income", "operating_margin"])];
}
