import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { getObservation, getRawIngest, listCanonicalFacts } from "@/lib/data-pool/store";
import type { CanonicalFact, DataObservation, RawIngest } from "@/lib/data-pool/types";
import { getPackage, packageBlobPath } from "@/lib/data-pool/workspace/store";
import type { DataPackageRecord } from "@/lib/data-pool/workspace/types";

export type OriginalLayerView = {
  packageId: string;
  originalFileName: string;
  blobPath: string;
  sha256: string;
  byteLength: number;
  /** Re-hash of on-disk blob matches stored sha256. */
  intact: boolean;
  immutable: true;
  note: string;
};

export type StructuredLayerView = {
  lifecycle: DataPackageRecord["lifecycle"];
  parsedRowCount: number | null;
  observations: Array<{
    observationId: string;
    entityId: string;
    metricId: string;
    value: number;
    unit: string;
    period: string | null;
    verificationStatus: string;
    rawIngestId: string;
    originalSha256: string | null;
  }>;
  note: string;
};

export type CanonicalLayerView = {
  packageCanonical: {
    observationIds: string[];
    approvedAt: string;
    approvedBy: string;
  } | null;
  /** Issued verified facts only — empty for creator_upload until independence verify. */
  issuedFacts: Array<{
    factId: string;
    entityId: string;
    metricId: string;
    value: number;
    version: string;
    sourceId: string;
  }>;
  note: string;
};

export type PackageLayerProjection = {
  packageId: string;
  original: OriginalLayerView;
  structured: StructuredLayerView;
  canonical: CanonicalLayerView;
  law: string;
};

export async function verifyOriginalIntegrity(packageId: string): Promise<{
  ok: boolean;
  sha256Stored: string | null;
  sha256Actual: string | null;
  reason?: string;
}> {
  const pkg = await getPackage(packageId);
  if (!pkg) return { ok: false, sha256Stored: null, sha256Actual: null, reason: "not_found" };
  try {
    const bytes = await readFile(packageBlobPath(pkg.blobPath));
    const actual = createHash("sha256").update(bytes).digest("hex");
    return {
      ok: actual === pkg.sha256,
      sha256Stored: pkg.sha256,
      sha256Actual: actual,
      reason: actual === pkg.sha256 ? undefined : "hash_mismatch",
    };
  } catch {
    return { ok: false, sha256Stored: pkg.sha256, sha256Actual: null, reason: "blob_missing" };
  }
}

function originalShaFromRaw(raw: RawIngest | null): string | null {
  if (!raw || typeof raw.payload !== "object" || raw.payload === null) return null;
  const payload = raw.payload as { originalSha256?: unknown };
  return typeof payload.originalSha256 === "string" ? payload.originalSha256 : null;
}

/**
 * Original ≠ Structured ≠ Canonical projection for one workspace package.
 * Agent / Access API must consume Canonical issued facts — never Original bytes as truth.
 */
export async function projectPackageLayers(packageId: string): Promise<PackageLayerProjection | null> {
  const pkg = await getPackage(packageId);
  if (!pkg) return null;

  const integrity = await verifyOriginalIntegrity(packageId);
  const original: OriginalLayerView = {
    packageId: pkg.id,
    originalFileName: pkg.originalFileName,
    blobPath: pkg.blobPath,
    sha256: pkg.sha256,
    byteLength: pkg.byteLength,
    intact: integrity.ok,
    immutable: true,
    note: "Raw original — byte-identical upload; never mutated by parse/map/canonicalize",
  };

  const observations: StructuredLayerView["observations"] = [];
  for (const obsId of pkg.canonical?.observationIds ?? []) {
    const obs = await getObservation(obsId);
    if (!obs) continue;
    const raw = await getRawIngest(obs.rawIngestId);
    observations.push({
      observationId: obs.id,
      entityId: obs.entityId,
      metricId: obs.metricId,
      value: obs.value,
      unit: obs.unit,
      period: obs.period,
      verificationStatus: obs.verificationStatus,
      rawIngestId: obs.rawIngestId,
      originalSha256: originalShaFromRaw(raw) ?? pkg.sha256,
    });
  }

  const structured: StructuredLayerView = {
    lifecycle: pkg.lifecycle,
    parsedRowCount: pkg.parsed?.rowCount ?? null,
    observations,
    note: "Structured observations — may be wrong; not Agent truth",
  };

  const issuedFacts: CanonicalLayerView["issuedFacts"] = [];
  const seenFact = new Set<string>();
  const entityIds = [...new Set(observations.map((row) => row.entityId))];
  for (const entityId of entityIds) {
    const facts = await listCanonicalFacts({ entityId });
    for (const fact of facts) {
      if (seenFact.has(fact.id)) continue;
      seenFact.add(fact.id);
      issuedFacts.push({
        factId: fact.id,
        entityId: fact.entityId,
        metricId: fact.metricId,
        value: fact.value,
        version: fact.version,
        sourceId: fact.sourceId,
      });
    }
  }

  const canonical: CanonicalLayerView = {
    packageCanonical: pkg.canonical
      ? {
          observationIds: pkg.canonical.observationIds,
          approvedAt: pkg.canonical.approvedAt,
          approvedBy: pkg.canonical.approvedBy,
        }
      : null,
    issuedFacts,
    note:
      issuedFacts.length === 0
        ? "No verified canonical facts yet — creator_upload stays structured until independence verify"
        : "Verified canonical facts only — safe for Agent / Access API",
  };

  return {
    packageId: pkg.id,
    original,
    structured,
    canonical,
    law: "Original ≠ Structured ≠ Canonical — Agent reads verified canonical only; original is write-once",
  };
}

/** Lineage helper: observation → raw → original sha (when present). */
export async function lineageForObservation(observationId: string): Promise<{
  observation: DataObservation | null;
  raw: RawIngest | null;
  originalSha256: string | null;
  canonicalFact: CanonicalFact | null;
}> {
  const observation = await getObservation(observationId);
  if (!observation) {
    return { observation: null, raw: null, originalSha256: null, canonicalFact: null };
  }
  const raw = await getRawIngest(observation.rawIngestId);
  const facts = await listCanonicalFacts({
    entityId: observation.entityId,
    metricIds: [observation.metricId],
    period: observation.period ?? undefined,
  });
  return {
    observation,
    raw,
    originalSha256: originalShaFromRaw(raw),
    canonicalFact: facts[0] ?? null,
  };
}
