/** Rimvio Data Pool — shared fact infrastructure (Action Hub independent). */

export type DataVerificationStatus =
  | "unverified"
  | "pending"
  | "partial"
  | "verified"
  | "conflict"
  | "rejected";

export type DataSourceKind =
  | "official_filing"
  | "market_data_provider"
  | "creator_upload"
  | "api"
  | "import_file"
  | "web_scrape";

export type AccountingBasis = "consolidated" | "separate" | "unknown";

export type MetricValueKind = "period_fixed" | "point_in_time";

export type EntityRecord = {
  id: string;
  name: string;
  kind: "company" | "security" | "country" | "product" | "other";
  aliases: string[];
  identifiers: Record<string, string>;
  createdAt: string;
};

export type MetricDefinition = {
  id: string;
  name: string;
  description: string;
  /** Default unit slug (e.g. KRW, ratio, percent). */
  unit: string;
  valueKind: MetricValueKind;
  createdAt: string;
};

export type DataSourceRecord = {
  id: string;
  name: string;
  kind: DataSourceKind;
  /** If this source cites another source id, independence collapses to the root. */
  citesSourceId: string | null;
  trustTier: "primary" | "secondary" | "tertiary";
  url?: string;
  creatorId?: string;
  createdAt: string;
};

export type SourceDocument = {
  id: string;
  sourceId: string;
  title: string;
  contentType: string;
  /** Relative path under Data Pool blob store, or inline for small JSON. */
  storagePath: string;
  sha256: string;
  collectedAt: string;
  publishedAt: string | null;
  byteLength: number;
};

/** Immutable raw ingest envelope. */
export type RawIngest = {
  id: string;
  sourceId: string;
  documentId: string | null;
  collectedAt: string;
  payloadKind: "json" | "text" | "file_ref";
  /** Original payload (JSON) or file pointer — never mutated after write. */
  payload: unknown;
  sha256: string;
};

/** Normalized observation — not canonical truth. */
export type DataObservation = {
  id: string;
  entityId: string;
  metricId: string;
  value: number;
  unit: string;
  period: string | null;
  accountingBasis: AccountingBasis;
  publishedAt: string | null;
  collectedAt: string;
  effectiveAt: string | null;
  sourceId: string;
  documentId: string | null;
  rawIngestId: string;
  verificationStatus: DataVerificationStatus;
  notes?: string;
};

export type DataValidation = {
  id: string;
  entityId: string;
  metricId: string;
  period: string | null;
  accountingBasis: AccountingBasis;
  unit: string;
  observationIds: string[];
  independentRootSourceIds: string[];
  status: DataVerificationStatus;
  adoptedObservationId: string | null;
  reason: string;
  createdAt: string;
};

/** Issued fact — only after verification gate. */
export type CanonicalFact = {
  id: string;
  entityId: string;
  metricId: string;
  value: number;
  unit: string;
  period: string | null;
  accountingBasis: AccountingBasis;
  publishedAt: string | null;
  collectedAt: string;
  effectiveAt: string | null;
  sourceId: string;
  validationId: string;
  version: string;
  verification: "verified";
  issuedAt: string;
  supersededBy: string | null;
};

export type DerivedFact = {
  id: string;
  entityId: string;
  metricId: string;
  value: number;
  unit: string;
  effectiveAt: string;
  formulaId: string;
  formula: string;
  inputFactIds: string[];
  inputVersions: string[];
  version: string;
  createdAt: string;
};

export type DataHistoryEvent = {
  id: string;
  at: string;
  kind: "ingest" | "normalize" | "validate" | "issue" | "supersede" | "derive" | "reject";
  refType: string;
  refId: string;
  detail: string;
};

export type DataContribution = {
  id: string;
  creatorId: string;
  sourceId: string;
  observationIds: string[];
  status: DataVerificationStatus;
  createdAt: string;
};

export type FactQuery = {
  entityId?: string;
  entityName?: string;
  metricIds?: string[];
  period?: string;
  asOf?: string;
  accountingBasis?: AccountingBasis;
  /** Default true — unverified never returned as facts. */
  requireVerified?: boolean;
};

export type FactQueryResult = {
  facts: CanonicalFact[];
  derived: DerivedFact[];
  missing: string[];
  citations: Array<{ factId: string; sourceId: string; version: string }>;
};