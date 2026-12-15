/**
 * Hub package: CSV folder merge → Excel report (Phase 2.3).
 * Discovery binds via csv_merge / xlsx Needs — not hardcoded in Agent Core.
 */
import path from "node:path";
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";
import { platformRoot } from "@/lib/action-platform/store";
import {
  resolveCsvMergeMode,
  runCsvMergeXlsx,
} from "@/lib/action-platform/csv-merge-xlsx";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const CSV_MERGE_XLSX_ACTION_ID = "data.csv-merge-xlsx";

export function buildCsvMergeXlsxManifest(): ActionManifest {
  return {
    id: CSV_MERGE_XLSX_ACTION_ID,
    name: "CSV 병합 Excel 보고서",
    version: "1.0.0",
    description:
      "허용 폴더의 CSV 파일들을 읽어 컬럼을 검증·병합한 뒤 Excel(xlsx) 보고서를 만들고 재검증합니다. 기본은 dry-run이며 실파일 쓰기는 allowRealFiles/Desktop + env 게이트가 필요합니다. Fixture 샘플은 실업무가 아닙니다.",
    category: "data",
    intent: "csv_merge_xlsx",
    role: "create",
    tags: ["data", "csv", "merge", "xlsx", "excel", "report", "file", "office", "windows"],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        sourceDir: { type: "string", description: "CSV가 있는 allowlisted 폴더" },
        outputPath: { type: "string", description: "출력 xlsx 경로 (allowlisted)" },
        confirmOverwrite: { type: "boolean", description: "기존 출력 덮어쓰기 승인" },
        fixture: { type: "boolean", description: "샘플 CSV fixture 모드" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "dryRun", "dataMode"],
      properties: {
        accepted: { type: "boolean" },
        dryRun: { type: "boolean" },
        dataMode: { type: "string" },
        status: { type: "string" },
        message: { type: "string" },
        sourceDir: { type: "string" },
        inputFiles: { type: "array" },
        inputFileCount: { type: "number" },
        inputRowCount: { type: "number" },
        outputRowCount: { type: "number" },
        columns: { type: "array" },
        outputPath: { type: "string" },
        outputBytes: { type: "number" },
        stages: { type: "array" },
        warnings: { type: "array" },
        verified: { type: "boolean" },
        verifyDetail: { type: "string" },
      },
    },
    preconditions: ["allowlisted sourceDir or fixture=true"],
    steps: [{ id: "csv_merge_xlsx", type: "invoke_registered" }],
    effects: ["csv merge", "xlsx artifact", "file verify"],
    permissions: [
      {
        id: "file-csv-merge",
        label: "CSV 병합·Excel 쓰기",
        scope: "file.allowlisted",
        risk: "medium",
      },
    ],
    platforms: ["windows", "cross-platform"],
    runtimeRequirements: { adapter: "windows-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    executionPolicy: {
      idempotency: "conditionally_idempotent",
      retryPolicy: "retry_after_verification",
      sideEffectLevel: "local",
      executionGuarantee: "at_least_once",
    },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "dry-run/fixture default; real CSV merge gated by env",
      testInput: { fixture: true },
      minRows: 0,
      discoverySynonyms: [
        "csv",
        "csv 합치",
        "csv 병합",
        "csv merge",
        "엑셀 보고서",
        "xlsx 보고서",
        "폴더 csv",
        "csv to excel",
      ],
    },
  };
}

export async function installCsvMergeXlsxHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildCsvMergeXlsxManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);

  registerActionHandler(CSV_MERGE_XLSX_ACTION_ID, async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const wantFixture = input.fixture === true;
    const mode = wantFixture
      ? "fixture"
      : resolveCsvMergeMode({
          dryRun: opts.dryRun,
          allowRealDesktop: opts.allowRealDesktop,
          allowRealFiles: (opts as { allowRealFiles?: boolean }).allowRealFiles,
        });

    const extraRoots = [path.join(platformRoot(), "workspace")];
    const result = await runCsvMergeXlsx({
      sourceDir: input.sourceDir,
      outputPath: input.outputPath,
      mode,
      confirmOverwrite: input.confirmOverwrite === true,
      extraRoots,
    });

    const checks: Array<{
      rule: "runtime_accepted" | "output_schema" | "file_exists" | "min_rows" | "columns";
      passed: boolean;
      detail: string;
    }> = [
      {
        rule: "runtime_accepted",
        passed: result.accepted,
        detail: result.message,
      },
    ];

    if (!result.dryRun && result.outputPath) {
      checks.push({
        rule: "file_exists",
        passed: result.verified && result.outputBytes > 80,
        detail: result.verifyDetail ?? `bytes=${result.outputBytes}`,
      });
      checks.push({
        rule: "min_rows",
        passed: result.outputRowCount >= 0 && result.verified,
        detail: `rows=${result.outputRowCount}`,
      });
      if (result.columns.length > 0) {
        checks.push({
          rule: "columns",
          passed: result.verified,
          detail: result.columns.join(","),
        });
      }
    }

    // Real path must not report live success without verify
    if (mode === "real" && result.accepted && !result.verified) {
      checks.push({
        rule: "runtime_accepted",
        passed: false,
        detail: "real mode requires verified=true",
      });
    }

    return {
      output: {
        accepted: result.accepted,
        dryRun: result.dryRun,
        dataMode: result.dataMode,
        status: result.status,
        message: result.message,
        sourceDir: result.sourceDir,
        inputFiles: result.inputFiles,
        inputFileCount: result.inputFileCount,
        inputRowCount: result.inputRowCount,
        outputRowCount: result.outputRowCount,
        columns: result.columns,
        outputPath: result.outputPath,
        outputBytes: result.outputBytes,
        stages: result.stages,
        warnings: result.warnings,
        verified: result.verified,
        verifyDetail: result.verifyDetail,
      },
      logs: [
        `csv-merge-xlsx mode=${mode} status=${result.status} files=${result.inputFileCount} rows=${result.outputRowCount} verified=${result.verified}`,
        ...result.stages.map((s) => `stage:${s.id}=${s.status} ${s.detail}`),
      ],
      checks,
    };
  });

  return { actionId: CSV_MERGE_XLSX_ACTION_ID };
}
