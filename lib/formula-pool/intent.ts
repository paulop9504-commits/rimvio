export type CompareMetricKey = "operating_margin" | "per" | "roe";

const METRIC_PATTERNS: Array<{ key: CompareMetricKey; re: RegExp; formulaId: string }> = [
  { key: "operating_margin", re: /영업이익률|operating\s*margin|마진/i, formulaId: "finance.operating-margin" },
  { key: "per", re: /\bper\b|주가수익|price\s*earnings/i, formulaId: "finance.per" },
  { key: "roe", re: /\broe\b|자기자본이익률|return\s*on\s*equity/i, formulaId: "finance.roe" },
];

export function wantsFinancialCompareExcel(utterance: string): boolean {
  const text = utterance.trim();
  if (!/(비교|compare|대비)/i.test(text)) return false;
  if (!/(엑셀|excel|xlsx|스프레드시트)/i.test(text)) return false;
  return discoverCompareMetrics(text).length >= 1;
}

export function discoverCompareMetrics(utterance: string): CompareMetricKey[] {
  const keys: CompareMetricKey[] = [];
  for (const row of METRIC_PATTERNS) {
    if (row.re.test(utterance)) keys.push(row.key);
  }
  if (keys.length === 0) {
    return ["operating_margin", "per", "roe"];
  }
  return keys;
}

export function formulaIdForMetric(metric: CompareMetricKey): string {
  const hit = METRIC_PATTERNS.find((row) => row.key === metric);
  return hit?.formulaId ?? "finance.operating-margin";
}

export function defaultComparePeriod(): string {
  return "2026-Q3";
}

export function defaultCompareAsOf(): string {
  return "2026-10-11T00:00:00.000Z";
}