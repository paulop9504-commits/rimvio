import type { MetricValueKind } from "@/lib/data-pool/types";

/** Whitelist AST — never eval user JS. */
export type FormulaAst =
  | { op: "ref"; slot: string }
  | { op: "const"; value: number }
  | { op: "div" | "mul" | "add" | "sub"; left: FormulaAst; right: FormulaAst };

export type FormulaSlot = {
  name: string;
  metricId: string;
  required: boolean;
  valueKind: MetricValueKind;
  description?: string;
};

export type FormulaDefinition = {
  id: string;
  version: string;
  name: string;
  description: string;
  purpose: string;
  /** Human-readable; not executed. */
  expression: string;
  ast: FormulaAst;
  slots: FormulaSlot[];
  outputMetricId: string;
  outputUnit: string;
  license: string;
  verificationStatus: "verified" | "trusted";
  creatorId: string;
  providerId: string;
  compatibility: string[];
};

export type FormulaEvaluateRequest = {
  formulaId: string;
  version?: string;
  entityId: string;
  period?: string | null;
  /** Required for point_in_time slots (e.g. PER price). */
  asOf?: string;
  /** Optional explicit fact ids per slot name. */
  slotFactIds?: Record<string, string>;
  /** Persist DerivedFact into Data Pool (default true). */
  persist?: boolean;
};

export type FormulaEvaluateResult = {
  formulaId: string;
  formulaVersion: string;
  expression: string;
  outputMetricId: string;
  value: number;
  unit: string;
  entityId: string;
  period: string | null;
  effectiveAt: string;
  inputFactIds: string[];
  inputVersions: string[];
  derivedFactId: string | null;
};
