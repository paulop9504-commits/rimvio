import type { DataPackageRecord, DataPackageValidation } from "@/lib/data-pool/workspace/types";

const STANDARD_FIELDS = new Set([
  "entity_id",
  "metric_id",
  "value",
  "unit",
  "period",
  "quarter",
  "effective_at",
  "revenue",
  "operating_profit",
  "operating_income",
  "net_income",
  "roe",
]);

export function runPackageValidation(pkg: DataPackageRecord): DataPackageValidation {
  const checks: DataPackageValidation["checks"] = [];
  const push = (rule: string, passed: boolean, detail: string) => {
    checks.push({ rule, passed, detail });
  };

  push("lifecycle_parsed", Boolean(pkg.parsed), pkg.parsed ? `rows=${pkg.parsed.rowCount}` : "not parsed");
  if (!pkg.parsed) {
    return { status: "fail", checks, at: new Date().toISOString() };
  }

  push("has_columns", pkg.parsed.columns.length > 0, `columns=${pkg.parsed.columns.length}`);
  push("row_count", pkg.parsed.rowCount > 0, `rows=${pkg.parsed.rowCount}`);

  for (const column of pkg.parsed.columns) {
    push(
      `column_type:${column.name}`,
      column.inferredType !== "unknown",
      `${column.inferredType} nulls=${column.nullCount}`,
    );
  }

  if (pkg.columnMapping && Object.keys(pkg.columnMapping).length > 0) {
    const targets = Object.values(pkg.columnMapping);
    const longFormat = ["entity_id", "metric_id", "value", "unit"].every((f) => targets.includes(f));
    const wideFinance = targets.some((f) =>
      ["revenue", "operating_profit", "net_income", "roe"].includes(f),
    );
    push("mapping_shape", longFormat || wideFinance, longFormat ? "long" : wideFinance ? "wide_finance" : "incomplete");
    if (!longFormat && !wideFinance) {
      push("mapping_required_long_or_wide", false, "need long-format facts or finance wide columns");
    }
    for (const target of targets) {
      push(`mapping_standard_field:${target}`, STANDARD_FIELDS.has(target), target);
    }
    if (pkg.schemaMapper?.approvedRows) {
      push("mapping_human_approved", Boolean(pkg.schemaMapper.approvedAt), pkg.schemaMapper.approvedAt ?? "draft only");
    }
  } else {
    push("mapping_present", false, "Schema mapping not applied — approve in Schema Mapper");
  }

  push("license", Boolean(pkg.license), pkg.license ?? "missing license (required before publish)");
  push("source_label", Boolean(pkg.sourceLabel), pkg.sourceLabel ?? "missing source label");

  const failed = checks.some((check) => !check.passed);
  const warningsOnly =
    !failed &&
    checks.some((check) => check.rule.includes("license") && !check.passed);
  void warningsOnly;
  return { status: failed ? "fail" : "pass", checks, at: new Date().toISOString() };
}

/** Structural validation only — not truth verification. */
export function validationLabel(): string {
  return "structural_validation";
}