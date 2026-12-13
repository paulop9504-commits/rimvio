/** Studio Data Workspace — ingest packages (original preserved, versions separate). */

export type DataPackageLifecycle =
  | "uploaded"
  | "parsed"
  | "mapped"
  | "validated"
  | "canonical"
  | "published";

export const LIFECYCLE_ORDER: DataPackageLifecycle[] = [
  "uploaded",
  "parsed",
  "mapped",
  "validated",
  "canonical",
  "published",
];

export type ColumnInference = {
  name: string;
  inferredType: "string" | "number" | "date" | "unknown";
  nullCount: number;
  duplicateCount: number;
};

export type DataPackageValidation = {
  status: "pass" | "fail" | "warning";
  checks: Array<{ rule: string; passed: boolean; detail: string; severity?: "error" | "warning" }>;
  at: string;
};

export type AutoMappingStatus =
  | "not_started"
  | "analyzing"
  | "suggested"
  | "needs_review"
  | "approved"
  | "failed";

export type ColumnMappingRow = {
  sourceColumn: string;
  standardFieldId: string | null;
  unit: string | null;
  confidence: number | null;
  excluded: boolean;
  excludeReason?: string;
  source: "ai" | "manual" | "none";
};

export type MappingHistoryEntry = {
  at: string;
  actorId: string;
  source: "ai" | "manual";
  before: string | null;
  after: string | null;
  column: string;
  reason?: string;
};

export type DataQualitySummary = {
  scorePercent: number;
  formatErrors: number;
  missingValues: number;
  duplicates: number;
  outliers: number;
  computedAt: string;
};

export type SchemaMapperState = {
  autoMappingStatus: AutoMappingStatus;
  sheetNames: string[];
  activeSheet: string;
  draftRows: ColumnMappingRow[];
  approvedRows: ColumnMappingRow[] | null;
  mappingVersion: number;
  mappingHistory: MappingHistoryEntry[];
  quality: DataQualitySummary | null;
  lastSavedAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
};

export type DataPackageRecord = {
  id: string;
  name: string;
  version: string;
  ownerId: string;
  lifecycle: DataPackageLifecycle;
  originalFileName: string;
  contentType: string;
  /** Immutable blob under workspace/blobs/ */
  blobPath: string;
  sha256: string;
  byteLength: number;
  license: string | null;
  sourceLabel: string | null;
  parsed?: {
    columns: ColumnInference[];
    rowCount: number;
    dataPath: string;
    /** Per-sheet cached data paths when XLSX */
    sheets?: Record<string, { dataPath: string; columns: ColumnInference[]; rowCount: number }>;
  };
  schemaMapper?: SchemaMapperState;
  /** Approved CSV header → Rimvio standard field (synced from schemaMapper.approvedRows). */
  columnMapping?: Record<string, string>;
  validation?: DataPackageValidation;
  canonical?: {
    observationIds: string[];
    approvedAt: string;
    approvedBy: string;
  };
  hubPublish?: {
    resourceId: string;
    resourceVersion: string;
    visibility: "private" | "shared" | "public";
    approvedAt: string;
    approvedBy: string;
  };
  history: Array<{ at: string; lifecycle: DataPackageLifecycle; detail: string }>;
  createdAt: string;
  updatedAt: string;
};

export type DataGridRow = Record<string, string | number | null>;

export type DataGridPage = {
  columns: ColumnInference[];
  rows: DataGridRow[];
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
};