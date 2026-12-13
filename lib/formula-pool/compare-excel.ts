import { buildXlsx } from "@/lib/action-platform/xlsx";
import type { Cell, TableData } from "@/lib/action-platform/types";
import type { FormulaEvidenceRecord } from "@/lib/formula-pool/evidence";

export type CompareRow = {
  entityName: string;
  entityId: string;
  period: string | null;
  operatingMargin: number | null;
  per: number | null;
  roe: number | null;
};

export function buildCompareWorkbook(rows: CompareRow[], evidence: FormulaEvidenceRecord[]): Buffer {
  const main: TableData = {
    title: "Financial Compare",
    columns: ["Entity", "Entity ID", "Period", "ROE", "PER", "Operating Margin"],
    rows: rows.map((row) => [
      row.entityName,
      row.entityId,
      row.period ?? "",
      formatRatio(row.roe),
      formatRatio(row.per),
      formatRatio(row.operatingMargin),
    ] satisfies Cell[]),
  };

  const evidenceTable: TableData = {
    title: "Formula Evidence",
    columns: ["Entity", "Metric", "Value", "Formula", "Input Versions", "Verified"],
    rows: evidence.map((row) => [
      row.entityName,
      row.outputMetricId,
      row.value,
      `${row.formulaId}@${row.formulaVersion}: ${row.expression}`,
      row.inputVersions.join(" · "),
      row.verified ? "yes" : "no",
    ]),
  };

  const combined: TableData = {
    title: "Rimvio Resource Compose",
    columns: main.columns,
    rows: [
      ...main.rows,
      [],
      ["— Evidence —", "", "", "", "", ""],
      ...evidenceTable.rows,
    ] as Cell[][],
  };

  return buildXlsx(combined);
}

function formatRatio(value: number | null): string | number {
  if (value === null) return "—";
  if (Math.abs(value) < 1) return Number(value.toFixed(4));
  return Number(value.toFixed(2));
}