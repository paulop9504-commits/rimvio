import {
  appendHistory,
  newDataId,
  putDocument,
  putObservation,
  putRawIngest,
  sha256Of,
} from "@/lib/data-pool/store";
import type {
  AccountingBasis,
  DataObservation,
  RawIngest,
  SourceDocument,
} from "@/lib/data-pool/types";

export type IngestObservationInput = {
  sourceId: string;
  entityId: string;
  metricId: string;
  value: number;
  unit: string;
  period: string | null;
  accountingBasis?: AccountingBasis;
  publishedAt?: string | null;
  effectiveAt?: string | null;
  /** Original payload preserved in Raw layer. */
  rawPayload: unknown;
  documentTitle?: string;
  contentType?: string;
  fileBytes?: Buffer;
  creatorId?: string;
};

/**
 * Raw → Structured (observation). Does NOT write Canonical.
 * Creator / import data starts as unverified|pending.
 */
export async function ingestObservation(input: IngestObservationInput): Promise<{
  raw: RawIngest;
  observation: DataObservation;
  document: SourceDocument | null;
}> {
  const collectedAt = new Date().toISOString();
  let document: SourceDocument | null = null;

  if (input.fileBytes) {
    const storagePath = pathJoin("blobs", `${newDataId("blob")}.bin`);
    document = {
      id: newDataId("doc"),
      sourceId: input.sourceId,
      title: input.documentTitle ?? "upload",
      contentType: input.contentType ?? "application/octet-stream",
      storagePath,
      sha256: sha256Of(input.fileBytes.toString("base64")),
      collectedAt,
      publishedAt: input.publishedAt ?? null,
      byteLength: input.fileBytes.length,
    };
    await putDocument(document, input.fileBytes);
  }

  const raw: RawIngest = {
    id: newDataId("raw"),
    sourceId: input.sourceId,
    documentId: document?.id ?? null,
    collectedAt,
    payloadKind: input.fileBytes ? "file_ref" : "json",
    payload: input.fileBytes
      ? { documentId: document!.id, storagePath: document!.storagePath }
      : input.rawPayload,
    sha256: sha256Of(input.rawPayload),
  };
  await putRawIngest(raw);
  await appendHistory({
    id: newDataId("hist"),
    at: collectedAt,
    kind: "ingest",
    refType: "raw",
    refId: raw.id,
    detail: `raw ingest source=${input.sourceId}`,
  });

  const observation: DataObservation = {
    id: newDataId("obs"),
    entityId: input.entityId,
    metricId: input.metricId,
    value: input.value,
    unit: input.unit,
    period: input.period,
    accountingBasis: input.accountingBasis ?? "consolidated",
    publishedAt: input.publishedAt ?? null,
    collectedAt,
    effectiveAt: input.effectiveAt ?? null,
    sourceId: input.sourceId,
    documentId: document?.id ?? null,
    rawIngestId: raw.id,
    verificationStatus: "unverified",
  };
  await putObservation(observation);
  await appendHistory({
    id: newDataId("hist"),
    at: collectedAt,
    kind: "normalize",
    refType: "observation",
    refId: observation.id,
    detail: `${observation.entityId} ${observation.metricId} ${observation.value} ${observation.unit}`,
  });

  return { raw, observation, document };
}

function pathJoin(...parts: string[]): string {
  return parts.join("/");
}
