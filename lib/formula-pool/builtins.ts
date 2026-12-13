import type { FormulaDefinition } from "@/lib/formula-pool/types";

export const BUILTIN_FORMULAS: FormulaDefinition[] = [
  {
    id: "finance.operating-margin",
    version: "1.0.0",
    name: "영업이익률",
    description: "Operating margin = operating_income / revenue (period-fixed).",
    purpose: "Profitability ratio from verified income statement facts",
    expression: "operating_income / revenue",
    ast: { op: "div", left: { op: "ref", slot: "operating_income" }, right: { op: "ref", slot: "revenue" } },
    slots: [
      {
        name: "revenue",
        metricId: "revenue",
        required: true,
        valueKind: "period_fixed",
        description: "Period revenue",
      },
      {
        name: "operating_income",
        metricId: "operating_income",
        required: true,
        valueKind: "period_fixed",
        description: "Period operating income",
      },
    ],
    outputMetricId: "operating_margin",
    outputUnit: "ratio",
    license: "CC BY 4.0",
    verificationStatus: "trusted",
    creatorId: "quant",
    providerId: "rimvio-formula",
    compatibility: ["data.finance", "action@1"],
  },
  {
    id: "finance.per",
    version: "1.0.0",
    name: "PER_계산식",
    description: "PER = price / eps. Price is point-in-time; EPS is period-fixed. Dilution flags belong in EPS fact metadata.",
    purpose: "Valuation multiple with explicit as-of price",
    expression: "price / eps",
    ast: { op: "div", left: { op: "ref", slot: "price" }, right: { op: "ref", slot: "eps" } },
    slots: [
      {
        name: "price",
        metricId: "price",
        required: true,
        valueKind: "point_in_time",
        description: "Share price at effectiveAt / asOf",
      },
      {
        name: "eps",
        metricId: "eps",
        required: true,
        valueKind: "period_fixed",
        description: "Earnings per share for period",
      },
    ],
    outputMetricId: "per",
    outputUnit: "ratio",
    license: "CC BY 4.0",
    verificationStatus: "verified",
    creatorId: "quant",
    providerId: "rimvio-formula",
    compatibility: ["data.finance", "action@1"],
  },
  {
    id: "finance.roe",
    version: "1.0.0",
    name: "ROE",
    description: "ROE = net_income / equity",
    purpose: "Return on equity from verified balance / income facts",
    expression: "net_income / equity",
    ast: { op: "div", left: { op: "ref", slot: "net_income" }, right: { op: "ref", slot: "equity" } },
    slots: [
      { name: "net_income", metricId: "net_income", required: true, valueKind: "period_fixed" },
      { name: "equity", metricId: "equity", required: true, valueKind: "period_fixed" },
    ],
    outputMetricId: "roe",
    outputUnit: "ratio",
    license: "CC BY 4.0",
    verificationStatus: "verified",
    creatorId: "quant",
    providerId: "rimvio-formula",
    compatibility: ["data.finance"],
  },
  {
    id: "finance.debt-ratio",
    version: "1.0.0",
    name: "부채비율",
    description: "Debt ratio = total_liabilities / total_assets",
    purpose: "Leverage ratio from verified balance-sheet facts",
    expression: "total_liabilities / total_assets",
    ast: {
      op: "div",
      left: { op: "ref", slot: "total_liabilities" },
      right: { op: "ref", slot: "total_assets" },
    },
    slots: [
      {
        name: "total_liabilities",
        metricId: "total_liabilities",
        required: true,
        valueKind: "period_fixed",
      },
      { name: "total_assets", metricId: "total_assets", required: true, valueKind: "period_fixed" },
    ],
    outputMetricId: "debt_ratio",
    outputUnit: "ratio",
    license: "CC BY 4.0",
    verificationStatus: "verified",
    creatorId: "quant",
    providerId: "rimvio-formula",
    compatibility: ["data.finance"],
  },
];

export function listBuiltinFormulas(): FormulaDefinition[] {
  return BUILTIN_FORMULAS.map((row) => structuredClone(row));
}

export function getBuiltinFormula(id: string, version?: string): FormulaDefinition | null {
  const hit = BUILTIN_FORMULAS.find(
    (row) => row.id === id && (version ? row.version === version : true),
  );
  return hit ? structuredClone(hit) : null;
}
