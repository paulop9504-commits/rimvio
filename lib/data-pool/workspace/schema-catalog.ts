export type SchemaFieldCategory = "finance" | "manufacturing" | "logistics" | "retail" | "statistics" | "common";

export type StandardSchemaField = {
  id: string;
  label: string;
  category: SchemaFieldCategory;
  dataType: "string" | "number" | "date" | "ratio";
  unit?: string;
  required: boolean;
  description: string;
};

export const STANDARD_SCHEMA_CATALOG: StandardSchemaField[] = [
  {
    id: "entity_id",
    label: "entity_id",
    category: "common",
    dataType: "string",
    required: true,
    description: "Stable entity identifier (e.g. KRX:005930)",
  },
  {
    id: "period",
    label: "period",
    category: "common",
    dataType: "string",
    required: false,
    description: "Reporting period (2026-Q3, YYYY-MM)",
  },
  {
    id: "quarter",
    label: "quarter",
    category: "finance",
    dataType: "string",
    required: false,
    description: "Quarter label from filings",
  },
  {
    id: "revenue",
    label: "revenue",
    category: "finance",
    dataType: "number",
    unit: "KRW",
    required: false,
    description: "Revenue · 매출액",
  },
  {
    id: "operating_profit",
    label: "operating_profit",
    category: "finance",
    dataType: "number",
    unit: "KRW",
    required: false,
    description: "Operating income · 영업이익",
  },
  {
    id: "operating_income",
    label: "operating_income",
    category: "finance",
    dataType: "number",
    unit: "KRW",
    required: false,
    description: "Alias for operating profit in Data Pool",
  },
  {
    id: "net_income",
    label: "net_income",
    category: "finance",
    dataType: "number",
    unit: "KRW",
    required: false,
    description: "Net income · 순이익",
  },
  {
    id: "roe",
    label: "roe",
    category: "finance",
    dataType: "ratio",
    unit: "ratio",
    required: false,
    description: "Return on equity (%)",
  },
  {
    id: "metric_id",
    label: "metric_id",
    category: "common",
    dataType: "string",
    required: true,
    description: "Long-format metric key",
  },
  {
    id: "value",
    label: "value",
    category: "common",
    dataType: "number",
    required: true,
    description: "Numeric fact value",
  },
  {
    id: "unit",
    label: "unit",
    category: "common",
    dataType: "string",
    required: true,
    description: "Unit slug (KRW, ratio, percent)",
  },
];

export function getSchemaField(id: string): StandardSchemaField | undefined {
  return STANDARD_SCHEMA_CATALOG.find((row) => row.id === id);
}