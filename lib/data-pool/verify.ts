import { appendHistory, getSource, newDataId, putCanonicalFact, putObservation, putValidation } from "@/lib/data-pool/store";
import type {
  CanonicalFact,
  DataObservation,
  DataSourceRecord,
  DataValidation,
  DataVerificationStatus,
} from "@/lib/data-pool/types";

/** Resolve citation chain to independent root source. */
export async function resolveIndependentRoot(sourceId: string): Promise<string> {
  const seen = new Set<string>();
  let current = sourceId;
  while (true) {
    if (seen.has(current)) return current;
    seen.add(current);
    const source = await getSource(current);
    if (!source?.citesSourceId) return current;
    current = source.citesSourceId;
  }
}

function valuesAgree(a: number, b: number, unit: string): boolean {
  if (unit === "ratio" || unit === "percent") return Math.abs(a - b) < 1e-6;
  // Allow 0.5% relative tolerance for large KRW figures
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return Math.abs(a - b) / scale <= 0.005;
}

function preferObservation(a: DataObservation, b: DataObservation, sources: Map<string, DataSourceRecord>): DataObservation {
  const sa = sources.get(a.sourceId);
  const sb = sources.get(b.sourceId);
  const tierRank = (tier: DataSourceRecord["trustTier"] | undefined) =>
    tier === "primary" ? 0 : tier === "secondary" ? 1 : 2;
  const ra = tierRank(sa?.trustTier);
  const rb = tierRank(sb?.trustTier);
  if (ra !== rb) return ra < rb ? a : b;
  if ((sa?.kind === "official_filing") !== (sb?.kind === "official_filing")) {
    return sa?.kind === "official_filing" ? a : b;
  }
  return a.collectedAt >= b.collectedAt ? a : b;
}

export type VerifyClusterResult = {
  validation: DataValidation;
  issued: CanonicalFact | null;
};

/**
 * Independence-aware verification.
 * Copies of the same root filing do not count as separate independent confirmations.
 * Majority vote alone never issues a canonical fact.
 */
export async function verifyObservationCluster(
  observations: DataObservation[],
): Promise<VerifyClusterResult> {
  if (observations.length === 0) {
    throw new Error("empty observation cluster");
  }
  const sample = observations[0]!;
  const sources = new Map<string, DataSourceRecord>();
  const rootByObs = new Map<string, string>();

  for (const obs of observations) {
    const root = await resolveIndependentRoot(obs.sourceId);
    rootByObs.set(obs.id, root);
    const source = await getSource(obs.sourceId);
    if (source) sources.set(obs.sourceId, source);
  }

  const byRoot = new Map<string, DataObservation[]>();
  for (const obs of observations) {
    const root = rootByObs.get(obs.id)!;
    const list = byRoot.get(root) ?? [];
    list.push(obs);
    byRoot.set(root, list);
  }

  const independentRoots = [...byRoot.keys()];
  const rootRepresentatives: DataObservation[] = [];
  for (const [, list] of byRoot) {
    let best = list[0]!;
    for (const obs of list.slice(1)) best = preferObservation(best, obs, sources);
    rootRepresentatives.push(best);
  }

  let status: DataVerificationStatus = "unverified";
  let adopted: DataObservation | null = null;
  let reason = "";

  const primary = rootRepresentatives.find((obs) => sources.get(obs.sourceId)?.kind === "official_filing");
  if (primary) {
    // Official filing wins — copies of the same root do not add independence.
    // Conflicting independent roots are recorded but do not block canonical issue.
    const conflicts = rootRepresentatives.filter(
      (obs) => obs.id !== primary.id && !valuesAgree(obs.value, primary.value, sample.unit),
    );
    status = "verified";
    adopted = primary;
    reason =
      conflicts.length === 0
        ? `official filing root ${rootByObs.get(primary.id)} adopted; ${independentRoots.length} independent root(s), copies collapsed`
        : `official filing adopted; excluded conflicting independent root(s): ${conflicts
            .map((c) => c.sourceId)
            .join(", ")} (not majority vote)`;
  } else if (independentRoots.length >= 2) {
    const values = rootRepresentatives.map((obs) => obs.value);
    const allAgree = values.every((value) => valuesAgree(value, values[0]!, sample.unit));
    if (allAgree) {
      status = "partial";
      adopted = rootRepresentatives.reduce((a, b) => preferObservation(a, b, sources));
      reason = "multiple independent non-primary sources agree — partial (no official filing)";
    } else {
      status = "conflict";
      reason = "independent sources disagree and no official filing present";
    }
  } else {
    status = "pending";
    reason = "single independent root — awaiting corroboration or official filing";
  }

  const validation: DataValidation = {
    id: newDataId("val"),
    entityId: sample.entityId,
    metricId: sample.metricId,
    period: sample.period,
    accountingBasis: sample.accountingBasis,
    unit: sample.unit,
    observationIds: observations.map((obs) => obs.id),
    independentRootSourceIds: independentRoots,
    status,
    adoptedObservationId: adopted?.id ?? null,
    reason,
    createdAt: new Date().toISOString(),
  };
  await putValidation(validation);

  for (const obs of observations) {
    const next: DataObservation = {
      ...obs,
      verificationStatus:
        status === "verified" && adopted && obs.id === adopted.id
          ? "verified"
          : status === "conflict"
            ? "conflict"
            : status === "partial" && adopted && obs.id === adopted.id
              ? "partial"
              : obs.verificationStatus === "unverified"
                ? status === "pending"
                  ? "pending"
                  : obs.verificationStatus
                : obs.verificationStatus,
    };
    // Align cluster statuses
    if (status === "verified") {
      next.verificationStatus = valuesAgree(obs.value, adopted!.value, sample.unit) ? "verified" : "conflict";
    } else if (status === "conflict") {
      next.verificationStatus = "conflict";
    } else if (status === "partial" && adopted && obs.id === adopted.id) {
      next.verificationStatus = "partial";
    } else if (status === "pending") {
      next.verificationStatus = "pending";
    }
    await putObservation(next);
  }

  await appendHistory({
    id: newDataId("hist"),
    at: validation.createdAt,
    kind: "validate",
    refType: "validation",
    refId: validation.id,
    detail: `${status}: ${reason}`,
  });

  let issued: CanonicalFact | null = null;
  // Only fully verified (official-backed) issues into Canonical — partial stays out
  if (status === "verified" && adopted) {
    issued = {
      id: newDataId("fact"),
      entityId: adopted.entityId,
      metricId: adopted.metricId,
      value: adopted.value,
      unit: adopted.unit,
      period: adopted.period,
      accountingBasis: adopted.accountingBasis,
      publishedAt: adopted.publishedAt,
      collectedAt: adopted.collectedAt,
      effectiveAt: adopted.effectiveAt,
      sourceId: adopted.sourceId,
      validationId: validation.id,
      version: "1.0.0",
      verification: "verified",
      issuedAt: new Date().toISOString(),
      supersededBy: null,
    };
    await putCanonicalFact(issued);
    await appendHistory({
      id: newDataId("hist"),
      at: issued.issuedAt,
      kind: "issue",
      refType: "canonical_fact",
      refId: issued.id,
      detail: `issued ${issued.metricId}=${issued.value} ${issued.unit} v${issued.version}`,
    });
  }

  return { validation, issued };
}
