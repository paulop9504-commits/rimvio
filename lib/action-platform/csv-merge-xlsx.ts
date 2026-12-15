/**
 * Phase 2.3 — CSV folder merge → Excel report (Hub Action logic, not Agent Core).
 * Allowlisted paths only. Dry-run / fixture / real honesty via dataMode + dryRun.
 */
import { access, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildXlsx, readXlsxTable } from "@/lib/action-platform/xlsx";
import { defaultAllowlistedRoots, resolveSafePath } from "@/lib/action-platform/os-local/sandbox-paths";
import type { Cell, TableData } from "@/lib/action-platform/types";

export type CsvMergeMode = "dry_run" | "real" | "fixture";

export type CsvMergeStage = {
  id: string;
  status: "ok" | "failed" | "skipped" | "partial";
  detail: string;
};

export type CsvMergeResult = {
  accepted: boolean;
  status:
    | "dry_run"
    | "fixture"
    | "completed"
    | "blocked"
    | "failed"
    | "partial"
    | "verify_failed"
    | "column_mismatch"
    | "no_csv"
    | "path_rejected"
    | "overwrite_blocked";
  message: string;
  dryRun: boolean;
  dataMode: "fixture" | "live";
  sourceDir: string | null;
  inputFiles: string[];
  inputFileCount: number;
  inputRowCount: number;
  outputRowCount: number;
  columns: string[];
  outputPath: string | null;
  outputBytes: number;
  stages: CsvMergeStage[];
  warnings: string[];
  verified: boolean;
  verifyDetail: string | null;
};

const FIXTURE_CSVS: Record<string, string> = {
  "sales-a.csv": "region,amount\nSeoul,100\nBusan,50\n",
  "sales-b.csv": "region,amount\nIncheon,75\nDaegu,25\n",
};

export function csvMergeAllowlistedRoots(extra: string[] = []): string[] {
  return [
    ...defaultAllowlistedRoots(),
    path.join(os.tmpdir(), "rimvio-csv-merge"),
    path.join(os.tmpdir(), "rimvio-os-local"),
    ...extra,
  ];
}

export function resolveCsvMergeMode(options: {
  dryRun?: boolean;
  allowRealDesktop?: boolean;
  allowRealFiles?: boolean;
  fixture?: boolean;
}): CsvMergeMode {
  if (options.fixture === true) return "fixture";
  if (options.dryRun === true) return "dry_run";
  const envOk =
    process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1" || process.env.RIMVIO_ALLOW_REAL_FILES === "1";
  const optOk = options.allowRealDesktop === true || options.allowRealFiles === true;
  if (envOk && optOk && options.dryRun !== true) return "real";
  return "dry_run";
}

/** Minimal CSV parse — quoted fields, comma delimiter. */
export function parseCsv(text: string): { columns: string[]; rows: string[][] } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { columns: [], rows: [] };
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const columns = parseLine(lines[0]!);
  const rows = lines.slice(1).map(parseLine);
  return { columns, rows };
}

function columnsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((c, i) => c === b[i]);
}

function toCells(rows: string[][], columns: string[]): Cell[][] {
  return rows.map((row) =>
    columns.map((_, i) => {
      const raw = row[i] ?? "";
      const n = Number(raw);
      return raw !== "" && Number.isFinite(n) && String(n) === raw ? n : raw;
    }),
  );
}

function sumAmountIfPresent(columns: string[], rows: Cell[][]): number | null {
  const idx = columns.findIndex((c) => /^amount|합계|금액|qty|quantity$/i.test(c));
  if (idx < 0) return null;
  let sum = 0;
  for (const row of rows) {
    const v = row[idx];
    if (typeof v === "number") sum += v;
    else {
      const n = Number(v);
      if (Number.isFinite(n)) sum += n;
    }
  }
  return sum;
}

export async function runCsvMergeXlsx(input: {
  sourceDir?: unknown;
  outputPath?: unknown;
  mode: CsvMergeMode;
  confirmOverwrite?: boolean;
  /** Extra allowlist roots (e.g. test ACTION_PLATFORM workspace). */
  extraRoots?: string[];
}): Promise<CsvMergeResult> {
  const stages: CsvMergeStage[] = [];
  const warnings: string[] = [];
  const roots = csvMergeAllowlistedRoots(input.extraRoots ?? []);

  const fail = (
    status: CsvMergeResult["status"],
    message: string,
    partial?: Partial<CsvMergeResult>,
  ): CsvMergeResult => ({
    accepted: false,
    status,
    message,
    dryRun: input.mode === "dry_run",
    dataMode: input.mode === "real" ? "live" : "fixture",
    sourceDir: null,
    inputFiles: [],
    inputFileCount: 0,
    inputRowCount: 0,
    outputRowCount: 0,
    columns: [],
    outputPath: null,
    outputBytes: 0,
    stages,
    warnings,
    verified: false,
    verifyDetail: null,
    ...partial,
  });

  // --- Fixture: in-memory sample CSVs ---
  if (input.mode === "fixture") {
    stages.push({ id: "source", status: "ok", detail: "fixture CSVs (sales-a/b)" });
    const tables = Object.entries(FIXTURE_CSVS).map(([name, body]) => {
      const parsed = parseCsv(body);
      return { name, ...parsed };
    });
    const columns = tables[0]!.columns;
    for (const t of tables) {
      if (!columnsEqual(columns, t.columns)) {
        stages.push({ id: "validate", status: "failed", detail: `column mismatch in ${t.name}` });
        return fail("column_mismatch", `Fixture CSV 컬럼 불일치: ${t.name}`);
      }
    }
    const mergedRows = tables.flatMap((t) => t.rows);
    stages.push({
      id: "merge",
      status: "ok",
      detail: `${tables.length} files → ${mergedRows.length} rows`,
    });
    const table: TableData = {
      title: "CSV Merge Fixture",
      columns,
      rows: toCells(mergedRows, columns),
    };
    const buf = buildXlsx(table);
    const outDir = path.join(os.tmpdir(), "rimvio-csv-merge", "fixture-out");
    await mkdir(outDir, { recursive: true });
    const outputPath = path.join(outDir, "csv-merge-fixture.xlsx");
    await writeFile(outputPath, buf);
    const verified = await verifyMergedXlsx(outputPath, columns, mergedRows.length);
    stages.push({
      id: "verify",
      status: verified.ok ? "ok" : "failed",
      detail: verified.detail,
    });
    return {
      accepted: verified.ok,
      status: verified.ok ? "fixture" : "verify_failed",
      message: verified.ok
        ? `Fixture CSV→Excel 완료 (샘플 데이터 · 실업무 아님): ${outputPath}`
        : `Fixture 검증 실패: ${verified.detail}`,
      dryRun: false,
      dataMode: "fixture",
      sourceDir: "(fixture)",
      inputFiles: Object.keys(FIXTURE_CSVS),
      inputFileCount: Object.keys(FIXTURE_CSVS).length,
      inputRowCount: mergedRows.length,
      outputRowCount: mergedRows.length,
      columns,
      outputPath,
      outputBytes: buf.length,
      stages,
      warnings: ["fixture sample — not live filesystem work"],
      verified: verified.ok,
      verifyDetail: verified.detail,
    };
  }

  const rawDir = String(input.sourceDir ?? "").trim();
  if (!rawDir) {
    stages.push({ id: "source", status: "failed", detail: "sourceDir required" });
    return fail("failed", "sourceDir(폴더 경로)가 필요합니다.");
  }

  const safeDir = resolveSafePath(rawDir, roots);
  if (!safeDir.ok) {
    stages.push({ id: "source", status: "failed", detail: safeDir.reason });
    return fail("path_rejected", `폴더 경로 거부: ${safeDir.reason}`);
  }
  stages.push({ id: "source", status: "ok", detail: safeDir.absolute });

  let entries: string[] = [];
  try {
    const dirents = await readdir(safeDir.absolute, { withFileTypes: true });
    entries = dirents
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(".csv"))
      .map((d) => d.name)
      .sort();
  } catch (error) {
    stages.push({
      id: "list",
      status: "failed",
      detail: error instanceof Error ? error.message : "readdir failed",
    });
    return fail("failed", `폴더를 읽을 수 없습니다: ${safeDir.absolute}`, {
      sourceDir: safeDir.absolute,
    });
  }
  stages.push({
    id: "list",
    status: entries.length ? "ok" : "failed",
    detail: `${entries.length} csv file(s)`,
  });
  if (entries.length === 0) {
    return fail("no_csv", `CSV 파일이 없습니다: ${safeDir.absolute}`, {
      sourceDir: safeDir.absolute,
      inputFiles: [],
    });
  }

  const defaultOut = path.join(safeDir.absolute, "csv-merge-report.xlsx");
  const rawOut = String(input.outputPath ?? defaultOut).trim() || defaultOut;
  const safeOut = resolveSafePath(rawOut, roots);
  if (!safeOut.ok) {
    stages.push({ id: "output", status: "failed", detail: safeOut.reason });
    return fail("path_rejected", `출력 경로 거부: ${safeOut.reason}`, {
      sourceDir: safeDir.absolute,
      inputFiles: entries,
      inputFileCount: entries.length,
    });
  }

  if (input.mode === "dry_run") {
    // Peek first CSV headers only (read-only) for planned columns
    let columns: string[] = [];
    let plannedRows = 0;
    const peekWarnings: string[] = [];
    for (const name of entries) {
      try {
        const body = await readFile(path.join(safeDir.absolute, name), "utf8");
        const parsed = parseCsv(body);
        if (columns.length === 0) columns = parsed.columns;
        else if (!columnsEqual(columns, parsed.columns)) {
          peekWarnings.push(`column mismatch risk: ${name}`);
        }
        plannedRows += parsed.rows.length;
      } catch {
        peekWarnings.push(`unreadable: ${name}`);
      }
    }
    stages.push({ id: "inspect", status: "ok", detail: `dry-run peek columns=${columns.join(",")}` });
    stages.push({ id: "merge", status: "skipped", detail: "dry-run — no merge write" });
    stages.push({ id: "xlsx", status: "skipped", detail: "dry-run — no xlsx write" });
    stages.push({ id: "verify", status: "skipped", detail: "dry-run" });
    return {
      accepted: true,
      status: "dry_run",
      message: `Dry-run: ${entries.length}개 CSV → Excel 병합 경로만 확인했습니다. 실제 파일은 쓰지 않았습니다. (실조작: allowRealFiles/Desktop + RIMVIO_ALLOW_REAL_FILES|DESKTOP=1)`,
      dryRun: true,
      dataMode: "fixture",
      sourceDir: safeDir.absolute,
      inputFiles: entries,
      inputFileCount: entries.length,
      inputRowCount: plannedRows,
      outputRowCount: plannedRows,
      columns,
      outputPath: safeOut.absolute,
      outputBytes: 0,
      stages,
      warnings: [...warnings, ...peekWarnings],
      verified: false,
      verifyDetail: "dry-run — not verified",
    };
  }

  // --- Real ---
  let outputExists = false;
  try {
    await access(safeOut.absolute, fsConstants.F_OK);
    outputExists = true;
  } catch {
    outputExists = false;
  }
  if (outputExists && input.confirmOverwrite !== true) {
    stages.push({ id: "overwrite", status: "failed", detail: "confirmOverwrite required" });
    return fail("overwrite_blocked", `출력 파일이 이미 있습니다. confirmOverwrite=true 필요: ${safeOut.absolute}`, {
      sourceDir: safeDir.absolute,
      inputFiles: entries,
      inputFileCount: entries.length,
      outputPath: safeOut.absolute,
    });
  }
  stages.push({
    id: "overwrite",
    status: "ok",
    detail: outputExists ? "overwrite confirmed" : "new file",
  });

  const loaded: Array<{ name: string; columns: string[]; rows: string[][] }> = [];
  for (const name of entries) {
    const full = path.join(safeDir.absolute, name);
    try {
      const body = await readFile(full, "utf8");
      if (Buffer.byteLength(body, "utf8") > 2_000_000) {
        warnings.push(`skipped large file (>2MB): ${name}`);
        stages.push({ id: `read:${name}`, status: "partial", detail: "too large" });
        continue;
      }
      const parsed = parseCsv(body);
      if (parsed.columns.length === 0) {
        warnings.push(`empty csv: ${name}`);
        stages.push({ id: `read:${name}`, status: "partial", detail: "empty" });
        continue;
      }
      loaded.push({ name, ...parsed });
      stages.push({
        id: `read:${name}`,
        status: "ok",
        detail: `${parsed.rows.length} rows`,
      });
    } catch (error) {
      warnings.push(`read failed: ${name}`);
      stages.push({
        id: `read:${name}`,
        status: "failed",
        detail: error instanceof Error ? error.message : "read failed",
      });
    }
  }

  if (loaded.length === 0) {
    stages.push({ id: "validate", status: "failed", detail: "no readable csv" });
    return fail("failed", "읽을 수 있는 CSV가 없습니다.", {
      sourceDir: safeDir.absolute,
      inputFiles: entries,
      inputFileCount: entries.length,
      warnings,
    });
  }

  const columns = loaded[0]!.columns;
  for (const t of loaded) {
    if (!columnsEqual(columns, t.columns)) {
      stages.push({
        id: "validate",
        status: "failed",
        detail: `column mismatch: ${t.name} vs ${loaded[0]!.name}`,
      });
      return fail(
        "column_mismatch",
        `CSV 컬럼이 일치하지 않습니다: ${loaded[0]!.name} ≠ ${t.name}`,
        {
          sourceDir: safeDir.absolute,
          inputFiles: loaded.map((l) => l.name),
          inputFileCount: loaded.length,
          columns,
          warnings,
        },
      );
    }
  }
  stages.push({ id: "validate", status: "ok", detail: `columns=${columns.join(",")}` });

  const mergedRows = loaded.flatMap((t) => t.rows);
  const inputRowCount = mergedRows.length;
  stages.push({
    id: "merge",
    status: "ok",
    detail: `${loaded.length} files → ${inputRowCount} rows`,
  });

  const cellRows = toCells(mergedRows, columns);
  const amountSum = sumAmountIfPresent(columns, cellRows);
  if (amountSum != null) {
    stages.push({ id: "transform", status: "ok", detail: `amount_sum=${amountSum}` });
  } else {
    stages.push({ id: "transform", status: "skipped", detail: "no amount column" });
  }

  const table: TableData = {
    title: "CSV Merge Report",
    columns,
    rows: cellRows,
  };
  let buf: Buffer;
  try {
    buf = buildXlsx(table);
    await mkdir(path.dirname(safeOut.absolute), { recursive: true });
    await writeFile(safeOut.absolute, buf);
    stages.push({
      id: "xlsx",
      status: "ok",
      detail: `${safeOut.absolute} (${buf.length} bytes)`,
    });
  } catch (error) {
    stages.push({
      id: "xlsx",
      status: "failed",
      detail: error instanceof Error ? error.message : "write failed",
    });
    return fail("failed", `Excel 생성/쓰기 실패: ${error instanceof Error ? error.message : "write"}`, {
      sourceDir: safeDir.absolute,
      inputFiles: loaded.map((l) => l.name),
      inputFileCount: loaded.length,
      inputRowCount,
      columns,
      warnings,
    });
  }

  const verified = await verifyMergedXlsx(safeOut.absolute, columns, inputRowCount, amountSum);
  stages.push({
    id: "verify",
    status: verified.ok ? "ok" : "failed",
    detail: verified.detail,
  });

  const partialReads = loaded.length < entries.length;
  const status: CsvMergeResult["status"] = !verified.ok
    ? "verify_failed"
    : partialReads
      ? "partial"
      : "completed";

  return {
    accepted: verified.ok,
    status,
    message: verified.ok
      ? partialReads
        ? `일부 CSV만 병합해 Excel을 만들었습니다 (${loaded.length}/${entries.length}): ${safeOut.absolute}`
        : `CSV ${loaded.length}개를 병합해 Excel을 만들고 검증했습니다: ${safeOut.absolute}`
      : `Excel 검증 실패: ${verified.detail}`,
    dryRun: false,
    dataMode: "live",
    sourceDir: safeDir.absolute,
    inputFiles: loaded.map((l) => l.name),
    inputFileCount: loaded.length,
    inputRowCount,
    outputRowCount: inputRowCount,
    columns,
    outputPath: safeOut.absolute,
    outputBytes: buf.length,
    stages,
    warnings,
    verified: verified.ok,
    verifyDetail: verified.detail,
  };
}

export async function verifyMergedXlsx(
  outputPath: string,
  expectedColumns: string[],
  expectedRows: number,
  expectedAmountSum?: number | null,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const st = await stat(outputPath);
    if (st.size < 80) return { ok: false, detail: `file too small (${st.size})` };
    const buf = await readFile(outputPath);
    if (buf.readUInt32LE(0) !== 0x04034b50) return { ok: false, detail: "not a zip/xlsx" };
    const table = readXlsxTable(buf);
    if (!table) return { ok: false, detail: "xlsx unreadable" };
    if (!columnsEqual(table.columns, expectedColumns)) {
      return {
        ok: false,
        detail: `columns mismatch: got [${table.columns.join(",")}] expected [${expectedColumns.join(",")}]`,
      };
    }
    if (table.rows.length !== expectedRows) {
      return {
        ok: false,
        detail: `row count ${table.rows.length} !== expected ${expectedRows}`,
      };
    }
    if (expectedAmountSum != null) {
      const got = sumAmountIfPresent(table.columns, table.rows);
      if (got !== expectedAmountSum) {
        return { ok: false, detail: `amount_sum ${got} !== expected ${expectedAmountSum}` };
      }
    }
    return {
      ok: true,
      detail: `xlsx ok bytes=${st.size} rows=${table.rows.length} cols=${table.columns.length}`,
    };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "verify failed" };
  }
}

/** Default test/demo source under tmp allowlist. */
export function defaultCsvMergeWorkRoot(): string {
  return path.join(os.tmpdir(), "rimvio-csv-merge");
}
