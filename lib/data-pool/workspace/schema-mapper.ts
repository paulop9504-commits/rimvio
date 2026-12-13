import {
  STANDARD_SCHEMA_CATALOG,
  getSchemaField,
  type StandardSchemaField,
} from "@/lib/data-pool/workspace/schema-catalog";
import type {
  ColumnMappingRow,
  DataPackageRecord,
  DataQualitySummary,
  MappingHistoryEntry,
  SchemaMapperState,
} from "@/lib/data-pool/workspace/types";

const FINANCE_RULES: Array<{ re: RegExp; fieldId: string; weight: number; reason: string }> = [
  { re: /매출|revenue|sales/i, fieldId: "revenue", weight: 0.92, reason: "revenue keyword" },
  { re: /영업이익|operating/i, fieldId: "operating_profit", weight: 0.9, reason: "operating profit keyword" },
  { re: /순이익|net\s*income/i, fieldId: "net_income", weight: 0.88, reason: "net income keyword" },
  { re: /roe|자기자본이익/i, fieldId: "roe", weight: 0.86, reason: "roe keyword" },
  { re: /분기|quarter|period/i, fieldId: "quarter", weight: 0.85, reason: "period keyword" },
  { re: /entity|종목|티커/i, fieldId: "entity_id", weight: 0.8, reason: "entity keyword" },
  { re: /unit|단위/i, fieldId: "unit", weight: 0.75, reason: "unit keyword" },
  { re: /^value$|값/i, fieldId: "value", weight: 0.7, reason: "value keyword" },
];

export function suggestMappingsForHeaders(headers: string[]): ColumnMappingRow[] {
  return headers.map((sourceColumn) => {
    let best: { fieldId: string; confidence: number; reason: string } | null = null;
    for (const rule of FINANCE_RULES) {
      if (!rule.re.test(sourceColumn)) continue;
      const confidence = Math.round(rule.weight * 100);
      if (!best || confidence > best.confidence) {
        best = { fieldId: rule.fieldId, confidence, reason: rule.reason };
      }
    }
    const field = best ? getSchemaField(best.fieldId) : null;
    return {
      sourceColumn,
      standardFieldId: best?.fieldId ?? null,
      unit: field?.unit ?? null,
      confidence: best?.confidence ?? null,
      excluded: false,
      source: best ? "ai" : "none",
    };
  });
}

export function computeDataQuality(
  headers: string[],
  rows: Array<Record<string, string | number | null>>,
): DataQualitySummary {
  let missing = 0;
  let totalCells = 0;
  const seen = new Set<string>();
  let duplicates = 0;
  let formatErrors = 0;
  let outliers = 0;

  for (const row of rows) {
    const key = JSON.stringify(row);
    if (seen.has(key)) duplicates++;
    else seen.add(key);
    for (const header of headers) {
      totalCells++;
      const value = row[header];
      if (value === null || value === "") missing++;
      if (typeof value === "string" && /[^\d.-]/.test(value) && /\d/.test(value)) formatErrors++;
      if (typeof value === "number" && Math.abs(value) > 1e15) outliers++;
    }
  }

  const missingRate = totalCells > 0 ? missing / totalCells : 0;
  const scorePercent = Math.max(
    0,
    Math.round(100 - missingRate * 40 - formatErrors * 2 - duplicates * 3 - outliers * 5),
  );

  return {
    scorePercent,
    formatErrors,
    missingValues: missing,
    duplicates,
    outliers,
    computedAt: new Date().toISOString(),
  };
}

export function initSchemaMapper(pkg: DataPackageRecord, headers: string[], sheetNames: string[], activeSheet: string): SchemaMapperState {
  const suggested = suggestMappingsForHeaders(headers);
  return {
    autoMappingStatus: suggested.some((row) => row.standardFieldId) ? "suggested" : "needs_review",
    sheetNames,
    activeSheet,
    draftRows: suggested,
    approvedRows: null,
    mappingVersion: 1,
    mappingHistory: [
      {
        at: new Date().toISOString(),
        actorId: "system",
        source: "ai",
        before: null,
        after: "batch_suggest",
        column: "*",
        reason: "AI automatically suggested mapping",
      },
    ],
    quality: null,
    lastSavedAt: null,
    approvedAt: null,
    approvedBy: null,
  };
}

export function rowsToColumnMapping(rows: ColumnMappingRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    if (row.excluded || !row.standardFieldId) continue;
    out[row.sourceColumn] = row.standardFieldId;
  }
  return out;
}

export function requiredFieldsMapped(rows: ColumnMappingRow[]): { complete: number; total: number; missing: string[] } {
  const required = STANDARD_SCHEMA_CATALOG.filter(
    (field) => field.required && field.category === "common",
  ).map((field) => field.id);
  const mapped = new Set(rows.filter((row) => !row.excluded && row.standardFieldId).map((row) => row.standardFieldId));
  const missing = required.filter((id) => !mapped.has(id));
  const longFormat = mapped.has("metric_id") && mapped.has("value") && mapped.has("unit");
  const entityOk = mapped.has("entity_id");
  const total = longFormat ? 3 : entityOk ? 1 : required.length;
  const complete = longFormat ? 3 : entityOk ? 1 : required.length - missing.length;
  if (longFormat) return { complete: 3, total: 3, missing: [] };
  return { complete, total: Math.max(total, 1), missing };
}

export function appendMappingHistory(
  state: SchemaMapperState,
  entry: Omit<MappingHistoryEntry, "at">,
): void {
  state.mappingHistory.unshift({ ...entry, at: new Date().toISOString() });
  state.mappingHistory = state.mappingHistory.slice(0, 50);
}

export function searchSchemaCatalog(query: string): StandardSchemaField[] {
  const q = query.trim().toLowerCase();
  if (!q) return STANDARD_SCHEMA_CATALOG;
  return STANDARD_SCHEMA_CATALOG.filter(
    (field) =>
      field.id.includes(q) ||
      field.label.includes(q) ||
      field.description.toLowerCase().includes(q) ||
      field.category.includes(q),
  );
}