import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { loadFixture, lowestPrice } from "@/lib/action-platform/fixtures";
import { ensureDir, newId, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type {
  ActionManifest,
  CheckResult,
  EvidenceRecord,
  ExecutionOutcome,
  ExecutionRecord,
  TableData,
} from "@/lib/action-platform/types";
import {
  quotesToTable,
  resolveStockQuoteProvider,
  type StockQuoteProvider,
  type StockQuoteRow,
} from "@/lib/action-platform/providers/stock-quote";
import { getActionHandler } from "@/lib/action-platform/runtime-handlers";
import { validateActionInput } from "@/lib/action-platform/validate";
import { resolveShutdownMode, runWindowsShutdown } from "@/lib/action-platform/windows-shutdown";
import { buildXlsx } from "@/lib/action-platform/xlsx";
import { recordUsage } from "@/lib/action-platform/usage";
import { allowsInProcessRetry } from "@/lib/resource-composition/workflow-contract";

export type ExecuteOptions = {
  actorId?: string;
  approvedNetwork?: boolean;
  /** Test-only stock provider. Never treated as live success. */
  stockProvider?: StockQuoteProvider;
  /** Required for destructive windows-local Actions (e.g. system.shutdown). */
  approvedDestructive?: boolean;
  /** Prefer dry-run (default). Real OS shutdown needs allowRealShutdown + env. */
  dryRun?: boolean;
  allowRealShutdown?: boolean;
  /** Real mspaint OS interact — needs allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1. */
  allowRealDesktop?: boolean;
  /** Real allowlisted file write (CSV→xlsx) — needs allowRealFiles + RIMVIO_ALLOW_REAL_FILES|DESKTOP=1. */
  allowRealFiles?: boolean;
  /** Real software install (winget) — needs allowRealInstall + RIMVIO_ALLOW_REAL_INSTALL=1. */
  allowRealInstall?: boolean;
  injectFailureOnce?: boolean;
  recordUsage?: boolean;
  /** Soft timeout for fixture/runOnce work. Default 30_000. */
  timeoutMs?: number;
  /** Same key + actionId returns the prior ExecutionRecord (duplicate prevention). */
  idempotencyKey?: string;
};

const executeOptionsStore = new AsyncLocalStorage<ExecuteOptions>();

/** Registered handlers may read current ExecuteOptions (dry-run / desktop gates). */
export function getCurrentExecuteOptions(): ExecuteOptions {
  return executeOptionsStore.getStore() ?? {};
}

let runtimeDispatchCount = 0;

/** Test hook: counts executeAction entries only (not capability-miss evidence). */
export function resetRuntimeDispatchCount(): void {
  runtimeDispatchCount = 0;
}

export function readRuntimeDispatchCount(): number {
  return runtimeDispatchCount;
}

const SECRET_KEY = /password|passwd|secret|api[_-]?key|token|authorization|credential|private[_-]?key/i;
const SECRET_VALUE = /sk_live|sk-|Bearer\s+[A-Za-z0-9._-]+|BEGIN (RSA |OPENSSH )?PRIVATE KEY/i;

/** Strip secret-like keys/values before Evidence persistence. */
export function redactForEvidence(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) {
      out[key] = "[redacted]";
      continue;
    }
    if (typeof raw === "string" && SECRET_VALUE.test(raw)) {
      out[key] = "[redacted]";
      continue;
    }
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      out[key] = redactForEvidence(raw as Record<string, unknown>);
      continue;
    }
    out[key] = raw;
  }
  return out;
}

function outcomeFromChecks(checks: CheckResult[], ran: boolean): ExecutionOutcome {
  if (!ran || checks.length === 0) return "failed";
  const passed = checks.filter((check) => check.passed).length;
  if (passed === checks.length) return "succeeded";
  if (passed > 0) return "partial";
  return "failed";
}

function failureReasonFrom(checks: CheckResult[], logs: string[]): string | null {
  const failed = checks.find((check) => !check.passed);
  if (failed) return `${failed.rule}: ${failed.detail}`;
  const last = logs[logs.length - 1];
  return last ?? "unknown failure";
}

function outputMatches(manifest: ActionManifest, output: Record<string, unknown>): string | null {
  for (const key of manifest.outputSchema.required ?? []) {
    const spec = manifest.outputSchema.properties[key];
    const value = output[key];
    if (value == null) return `output.${key} is missing`;
    if (spec?.type === "number" && typeof value !== "number") return `output.${key} must be a number`;
    if (spec?.type === "string" && typeof value !== "string") return `output.${key} must be a string`;
    if (spec?.type === "boolean" && typeof value !== "boolean") return `output.${key} must be a boolean`;
    if (spec?.type === "array" && !Array.isArray(value)) return `output.${key} must be an array`;
    if (spec?.type === "object" && (typeof value !== "object" || value === null || Array.isArray(value))) {
      return `output.${key} must be an object`;
    }
  }
  return null;
}

function checkTable(
  manifest: ActionManifest,
  table: TableData,
  output: Record<string, unknown>,
  artifact: Buffer | null,
): CheckResult[] {
  const checks: CheckResult[] = [];
  for (const rule of manifest.verification.rules) {
    if (rule === "file_exists") {
      const passed = Boolean(artifact && artifact.length > 80 && artifact.readUInt32LE(0) === 0x04034b50);
      checks.push({
        rule,
        passed,
        detail: passed ? `xlsx ${artifact!.length} bytes` : "xlsx 파일이 생성되지 않았습니다.",
      });
    } else if (rule === "output_schema") {
      const error = outputMatches(manifest, output);
      checks.push({ rule, passed: !error, detail: error ?? "output schema matches" });
    } else if (rule === "min_rows") {
      const count = Number(output.rowCount ?? 0);
      const passed = count >= manifest.metadata.minRows;
      checks.push({
        rule,
        passed,
        detail: passed ? `${count} rows` : `rows ${count} < ${manifest.metadata.minRows}`,
      });
    } else if (rule === "columns") {
      const passed = table.columns.length > 0 && table.columns.every((column) => column.length > 0);
      checks.push({ rule, passed, detail: passed ? table.columns.join(", ") : "columns missing" });
    } else if (rule === "lowest_price") {
      const best = lowestPrice(table);
      const passed = Boolean(best && output.lowestPrice === best.price && output.lowestSeller === best.seller);
      checks.push({
        rule,
        passed,
        detail: passed ? `${best?.seller} ${best?.price}` : "최저가가 표의 최솟값과 다릅니다.",
      });
    } else if (rule === "runtime_accepted") {
      checks.push({
        rule,
        passed: false,
        detail: "runtime_accepted is not used for table Actions",
      });
    } else if (rule === "live_quotes" || rule === "companies_covered") {
      checks.push({ rule, passed: false, detail: `${rule} is not used for fixture table Actions` });
    }
  }
  return checks;
}

function checkStockBrief(
  manifest: ActionManifest,
  quotes: StockQuoteRow[],
  requested: string[],
  output: Record<string, unknown>,
  artifact: Buffer | null,
  providerKind: "live" | "mock",
): CheckResult[] {
  const checks: CheckResult[] = [];
  for (const rule of manifest.verification.rules) {
    if (rule === "file_exists") {
      const passed = Boolean(artifact && artifact.length > 80 && artifact.readUInt32LE(0) === 0x04034b50);
      checks.push({
        rule,
        passed,
        detail: passed ? `xlsx ${artifact!.length} bytes` : "xlsx 파일이 생성되지 않았습니다.",
      });
    } else if (rule === "output_schema") {
      const error = outputMatches(manifest, output);
      checks.push({ rule, passed: !error, detail: error ?? "output schema matches" });
    } else if (rule === "min_rows") {
      const count = Number(output.rowCount ?? quotes.length);
      const passed = count >= manifest.metadata.minRows;
      checks.push({
        rule,
        passed,
        detail: passed ? `${count} rows` : `rows ${count} < ${manifest.metadata.minRows}`,
      });
    } else if (rule === "columns") {
      checks.push({
        rule: "columns",
        passed: true,
        detail: "기업명, 종목 코드, 시장, 주가, 통화, 기준 날짜 및 시각, 출처, 데이터 상태",
      });
    } else if (rule === "live_quotes") {
      if (providerKind === "mock") {
        checks.push({
          rule,
          passed: false,
          detail: "mock Provider 결과는 live 성공이 아닙니다.",
        });
        continue;
      }
      const ok = quotes.filter(
        (row) =>
          row.status === "ok" &&
          typeof row.price === "number" &&
          Boolean(row.asOf) &&
          Boolean(row.sourceUrl) &&
          row.sourceUrl?.startsWith("http"),
      );
      checks.push({
        rule,
        passed: ok.length > 0 && ok.length === quotes.filter((row) => row.status === "ok").length,
        detail: `${ok.length}/${quotes.length} live quotes with price, asOf, sourceUrl`,
      });
    } else if (rule === "companies_covered") {
      const covered = requested.every((name) =>
        quotes.some((row) => row.query === name || row.companyName === name),
      );
      checks.push({
        rule,
        passed: covered && quotes.length >= requested.length,
        detail: covered ? `${quotes.length} companies processed` : "요청 기업이 모두 처리되지 않았습니다.",
      });
    }
  }
  return checks;
}

function checkShutdownOutput(manifest: ActionManifest, output: Record<string, unknown>): CheckResult[] {
  const checks: CheckResult[] = [];
  for (const rule of manifest.verification.rules) {
    if (rule === "runtime_accepted") {
      const accepted = output.accepted === true;
      const poweredOffClaim = output.machinePoweredOff === true;
      const passed = accepted && !poweredOffClaim;
      checks.push({
        rule,
        passed,
        detail: poweredOffClaim
          ? "전원 차단 완료를 거짓으로 보고할 수 없습니다."
          : accepted
            ? `accepted status=${String(output.status)}`
            : "Runtime이 종료 요청을 접수하지 않았습니다.",
      });
    } else if (rule === "output_schema") {
      const error = outputMatches(manifest, output);
      checks.push({ rule, passed: !error, detail: error ?? "output schema matches" });
    }
  }
  return checks;
}

async function runOnce(
  manifest: ActionManifest,
  input: Record<string, unknown>,
  executionId: string,
  options: ExecuteOptions,
): Promise<{
  output: Record<string, unknown>;
  logs: string[];
  checks: CheckResult[];
  artifact: Buffer | null;
  fileName: string | null;
  table: TableData | null;
}> {
  const logs: string[] = [];
  const tables = new Map<string, TableData>();
  let artifact: Buffer | null = null;
  let fileName: string | null = null;
  for (const step of manifest.steps) {
    if (step.type === "invoke_registered") {
      const handler = getActionHandler(manifest.id);
      if (!handler) {
        const detail = `Runtime handler not registered for ${manifest.id}`;
        logs.push(`${step.id}: ${detail}`);
        return {
          output: { accepted: false, status: "handler_missing", message: detail },
          logs,
          checks: [{ rule: "runtime_accepted", passed: false, detail }],
          artifact: null,
          fileName: null,
          table: null,
        };
      }
      const result = await handler({ manifest, input, executionId });
      logs.push(...result.logs);
      const schemaError = outputMatches(manifest, result.output);
      const checks = [...result.checks];
      if (manifest.verification.rules.includes("output_schema")) {
        checks.push({
          rule: "output_schema",
          passed: !schemaError,
          detail: schemaError ?? "output schema matches",
        });
      }
      if (manifest.verification.rules.includes("runtime_accepted")) {
        checks.push({
          rule: "runtime_accepted",
          passed: result.output.accepted === true,
          detail:
            result.output.accepted === true
              ? "handler accepted"
              : "handler did not set accepted=true",
        });
      }
      // Prefer handler dataMode (e.g. paint live after UI Interact); dry-run never live
      const handlerMode = result.output.dataMode;
      const dataMode =
        result.output.dryRun === true
          ? "fixture"
          : handlerMode === "live" || handlerMode === "fixture"
            ? handlerMode
            : manifest.metadata.dataMode;
      const image = result.output.image;
      const format = result.output.format;
      if (typeof image === "string" && image.includes("<svg") && (format === "svg" || format == null)) {
        artifact = Buffer.from(image, "utf8");
        const subject = typeof result.output.subject === "string" ? result.output.subject : "drawing";
        const safeSubject = subject.replace(/[^a-z0-9_-]+/gi, "") || "drawing";
        fileName = `${safeSubject}.svg`;
        const stored = path.join(platformRoot(), "artifacts", `${safeSegment(executionId)}.xlsx`);
        await ensureDir(path.dirname(stored));
        await writeFile(stored, artifact);
      }
      return {
        output: { ...result.output, dataMode },
        logs,
        checks,
        artifact,
        fileName,
        table: null,
      };
    }
    if (step.type === "stock_brief") {
      const requested = Array.isArray(input.companies)
        ? input.companies.map((item) => String(item))
        : [];
      const market = typeof input.market === "string" ? input.market : "KRX";
      let provider: StockQuoteProvider;
      try {
        provider = resolveStockQuoteProvider(options.stockProvider);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "provider resolve failed";
        logs.push(`${step.id}: ${detail}`);
        return {
          output: { accepted: false, status: "provider_config", message: detail, dataMode: "fixture" },
          logs,
          checks: [{ rule: "live_quotes", passed: false, detail }],
          artifact: null,
          fileName: null,
          table: null,
        };
      }
      const collectedAt = new Date().toISOString();
      logs.push(`${step.id}: provider=${provider.id} kind=${provider.kind}`);
      const quotes = await provider.fetchQuotes(requested, market);
      const okCount = quotes.filter((row) => row.status === "ok").length;
      if (quotes.some((row) => row.status === "missing_key")) {
        const detail = quotes.find((row) => row.status === "missing_key")?.error ?? "API Key 없음";
        logs.push(`${step.id}: ${detail}`);
        return {
          output: {
            accepted: false,
            status: "missing_key",
            message: detail,
            dataMode: "fixture",
            companies: quotes,
            source_urls: [],
            collected_at: collectedAt,
            verification: { ok: false, reason: detail },
            report_file: "",
          },
          logs,
          checks: [{ rule: "live_quotes", passed: false, detail }],
          artifact: null,
          fileName: null,
          table: null,
        };
      }
      const table = quotesToTable(quotes, collectedAt);
      artifact = buildXlsx(table);
      fileName = step.filename;
      const artifactPath = path.join(platformRoot(), "artifacts", `${safeSegment(executionId)}.xlsx`);
      await ensureDir(path.dirname(artifactPath));
      await writeFile(artifactPath, artifact);
      const sourceUrls = quotes.map((row) => row.sourceUrl).filter((url): url is string => Boolean(url));
      const dataMode = provider.kind === "live" && okCount > 0 ? "live" : "fixture";
      const output: Record<string, unknown> = {
        companies: quotes,
        source_urls: sourceUrls,
        collected_at: collectedAt,
        verification: {
          okCount,
          requested: requested.length,
          provider: provider.id,
          providerKind: provider.kind,
          timeliness: quotes.find((row) => row.timeliness)?.timeliness ?? null,
        },
        report_file: fileName,
        fileName,
        rowCount: quotes.length,
        dataMode,
        provider: provider.id,
        providerKind: provider.kind,
      };
      logs.push(`${step.id}: wrote ${fileName} ok=${okCount}/${quotes.length} dataMode=${dataMode}`);
      return {
        output,
        logs,
        checks: checkStockBrief(manifest, quotes, requested, output, artifact, provider.kind),
        artifact,
        fileName,
        table,
      };
    }
    if (step.type === "windows_shutdown") {
      const mode = resolveShutdownMode({
        dryRun: options.dryRun,
        allowRealShutdown: options.allowRealShutdown,
      });
      logs.push(`${step.id}: windows-local mode=${mode} (fixed delay Manifest=${step.delaySeconds}s)`);
      const result = await runWindowsShutdown(mode);
      const output: Record<string, unknown> = {
        accepted: result.accepted,
        status: result.status,
        message: result.message,
        command: result.command,
        dryRun: result.dryRun,
        machinePoweredOff: result.machinePoweredOff,
        // P0-4: dry-run must never report live dataMode
        dataMode: result.dryRun ? "fixture" : manifest.metadata.dataMode,
      };
      logs.push(`${step.id}: ${result.status} · ${result.message}`);
      return {
        output,
        logs,
        checks: checkShutdownOutput(manifest, output),
        artifact: null,
        fileName: null,
        table: null,
      };
    }
    if (step.type === "emit_table") {
      const table = loadFixture(step.fixtureId, input);
      if (!table) {
        logs.push(`${step.id}: fixture ${step.fixtureId} 없음`);
        return { output: {}, logs, checks: [], artifact: null, fileName: null, table: null };
      }
      tables.set(step.id, { ...table, title: step.title });
      logs.push(`${step.id}: ${table.rows.length} rows from ${step.fixtureId}`);
    } else if (step.type === "write_xlsx") {
      const table = tables.get(step.from);
      if (!table) {
        logs.push(`${step.id}: source table missing`);
        return { output: {}, logs, checks: [], artifact: null, fileName: null, table: null };
      }
      artifact = buildXlsx(table);
      fileName = step.filename;
      const artifactPath = path.join(platformRoot(), "artifacts", `${safeSegment(executionId)}.xlsx`);
      await ensureDir(path.dirname(artifactPath));
      await writeFile(artifactPath, artifact);
      const best = lowestPrice(table);
      const output: Record<string, unknown> = {
        fileName,
        rowCount: table.rows.length,
        dataMode: manifest.metadata.dataMode,
      };
      if (best) {
        output.lowestPrice = best.price;
        output.lowestSeller = best.seller;
      }
      logs.push(`${step.id}: wrote ${fileName}`);
      const checks = checkTable(manifest, table, output, artifact);
      return { output, logs, checks, artifact, fileName, table };
    } else if (step.type === "write_workspace_file") {
      const fromKey = step.fromInput ?? "content";
      const body = String(input[fromKey] ?? "");
      const rel = step.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!rel || rel.includes("..") || path.isAbsolute(rel)) {
        const detail = "workspace path rejected (sandbox only)";
        logs.push(`${step.id}: ${detail}`);
        return {
          output: { accepted: false, status: "path_rejected", message: detail },
          logs,
          checks: [{ rule: "runtime_accepted", passed: false, detail }],
          artifact: null,
          fileName: null,
          table: null,
        };
      }
      const workspaceRoot = path.join(platformRoot(), "workspace");
      const target = path.join(workspaceRoot, ...rel.split("/").map((part) => safeSegment(part)));
      if (!target.startsWith(workspaceRoot)) {
        const detail = "workspace path escaped sandbox";
        logs.push(`${step.id}: ${detail}`);
        return {
          output: { accepted: false, status: "path_rejected", message: detail },
          logs,
          checks: [{ rule: "runtime_accepted", passed: false, detail }],
          artifact: null,
          fileName: null,
          table: null,
        };
      }
      await ensureDir(path.dirname(target));
      const buf = Buffer.from(body, "utf8");
      await writeFile(target, buf);
      artifact = buf;
      fileName = path.basename(target);
      const output: Record<string, unknown> = {
        accepted: true,
        fileName,
        relativePath: rel,
        bytes: buf.length,
        workspacePath: target,
        dataMode: manifest.metadata.dataMode,
      };
      logs.push(`${step.id}: wrote workspace/${rel} bytes=${buf.length}`);
      const checks: CheckResult[] = [
        { rule: "runtime_accepted", passed: true, detail: "workspace file written" },
        { rule: "file_exists", passed: true, detail: target },
        {
          rule: "output_schema",
          passed: !outputMatches(manifest, output),
          detail: outputMatches(manifest, output) ?? "output schema matches",
        },
      ];
      return { output, logs, checks, artifact, fileName, table: null };
    }
  }
  logs.push("executable step missing");
  return { output: {}, logs, checks: [], artifact: null, fileName: null, table: null };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function authorizeAction(
  manifest: ActionManifest,
  options: ExecuteOptions,
): { ok: boolean; reason: string } {
  const destructive = manifest.permissions.some((permission) => permission.destructive);
  const adapter = manifest.runtimeRequirements.adapter;

  if (destructive && !options.approvedDestructive) {
    return {
      ok: false,
      reason: "파괴적 시스템 Action은 명시적 확인(approvedDestructive)이 필요합니다.",
    };
  }
  if (destructive && options.approvedDestructive) {
    return { ok: true, reason: "destructive 승인됨 (Runtime만 OS 명령 실행)." };
  }

  if (manifest.runtimeRequirements.network && !options.approvedNetwork) {
    return { ok: false, reason: "외부 네트워크 실행은 승인이 필요합니다." };
  }

  // Local sandboxed adapters — no network gate.
  if (adapter === "fixture" || adapter === "file" || adapter === "code") {
    return { ok: true, reason: `${adapter} 로컬 샌드박스 실행.` };
  }
  if (adapter === "windows-local") {
    return { ok: true, reason: "windows-local non-destructive (Interact dry-run / registered handler)." };
  }
  if (adapter === "macos-local") {
    return { ok: true, reason: "macos-local allowlisted FS/app (Accessibility UI Automation not claimed)." };
  }

  if (!options.approvedNetwork) {
    return { ok: false, reason: `${adapter} 런타임은 아직 승인된 연결이 없습니다.` };
  }
  const elevated = manifest.permissions.find(
    (permission) => permission.risk === "high" || permission.risk === "critical",
  );
  if (elevated && !options.approvedNetwork) {
    return { ok: false, reason: `${elevated.label} 권한이 필요합니다.` };
  }
  return { ok: true, reason: "승인된 런타임 실행." };
}

function idempotencyPath(actionId: string, key: string): string {
  const digest = createHash("sha256").update(`${actionId}:${key}`).digest("hex").slice(0, 32);
  return path.join(platformRoot(), "idempotency", `${digest}.json`);
}

async function writeEvidence(record: EvidenceRecord): Promise<void> {
  await writeJson(path.join(platformRoot(), "evidence", `${safeSegment(record.id)}.json`), record);
}

async function buildFailedRecord(
  manifest: ActionManifest,
  input: Record<string, unknown>,
  options: ExecuteOptions,
  executionId: string,
  createdAt: string,
  checks: CheckResult[],
  logs: string[],
  failureReason: string,
): Promise<ExecutionRecord> {
  const finishedAt = new Date().toISOString();
  const evidenceId = newId("evd");
  const outcome: ExecutionOutcome = "failed";
  const evidence: EvidenceRecord = {
    id: evidenceId,
    executionId,
    actionId: manifest.id,
    actionVersion: manifest.version,
    createdAt,
    finishedAt,
    runtime: {
      adapter: manifest.runtimeRequirements.adapter,
      network: manifest.runtimeRequirements.network,
    },
    dataMode: manifest.metadata.dataMode,
    input: redactForEvidence(input),
    output: {},
    checks,
    verified: false,
    outcome,
    failureReason,
    retried: false,
    recoveryAttempts: [],
    artifactSha256: null,
  };
  await writeEvidence(evidence);
  const record: ExecutionRecord = {
    id: executionId,
    actionId: manifest.id,
    actionVersion: manifest.version,
    status: "failed",
    outcome,
    verified: false,
    dataMode: manifest.metadata.dataMode,
    input: redactForEvidence(input),
    output: {},
    logs,
    checks,
    recoveryAttempts: [],
    evidenceId,
    artifactFileName: null,
    createdAt,
    finishedAt,
    creatorId: manifest.metadata.creatorId,
    runtimeAdapter: manifest.runtimeRequirements.adapter,
    failureReason,
    idempotencyKey: options.idempotencyKey ?? null,
  };
  await persistExecution(record, null);
  return record;
}

/** Failure evidence when Hub has no executable Action. Does not dispatch Runtime. */
export async function recordCapabilityMiss(input: {
  utterance: string;
  actionId: string | null;
  actionVersion: string | null;
  deployment: string;
  reason: string;
  adapter?: ActionManifest["runtimeRequirements"]["adapter"];
  /** Structured Hub gap — Creator registration hints (A2). */
  capabilityNeed?: {
    goal: string;
    tasks: string[];
    needs: string[];
    preferredRoles: string[];
    suggestedResource: {
      intent: string;
      domain: string;
      role: string;
      requiredOutputs: string[];
      inputHints: string[];
    };
  };
}): Promise<string> {
  const createdAt = new Date().toISOString();
  const evidenceId = newId("evd");
  const executionId = newId("miss");
  const evidence: EvidenceRecord = {
    id: evidenceId,
    executionId,
    actionId: input.actionId ?? "none",
    actionVersion: input.actionVersion ?? "0.0.0",
    createdAt,
    finishedAt: createdAt,
    runtime: { adapter: input.adapter ?? "fixture", network: false },
    dataMode: "fixture",
    input: {
      utterance: input.utterance.slice(0, 240),
      deployment: input.deployment,
      capabilityNeed: input.capabilityNeed ?? null,
    },
    output: {
      accepted: false,
      status: "not_dispatched",
      message: input.reason,
      capabilityNeed: input.capabilityNeed ?? null,
    },
    checks: [
      { rule: "hub_deployment", passed: false, detail: input.reason },
      ...(input.capabilityNeed
        ? [
            {
              rule: "capability_schema_hint",
              passed: false,
              detail: `suggested intent=${input.capabilityNeed.suggestedResource.intent} role=${input.capabilityNeed.suggestedResource.role}`,
            },
          ]
        : []),
    ],
    verified: false,
    outcome: "failed",
    failureReason: input.reason,
    retried: false,
    recoveryAttempts: [],
    artifactSha256: null,
  };
  await writeEvidence(evidence);
  return evidenceId;
}

export async function executeAction(
  manifest: ActionManifest,
  input: Record<string, unknown>,
  options: ExecuteOptions = {},
): Promise<ExecutionRecord> {
  runtimeDispatchCount += 1;
  const createdAt = new Date().toISOString();
  const declaredTimeout = manifest.executionPolicy?.timeoutMs;
  const timeoutMs =
    options.timeoutMs ??
    (typeof declaredTimeout === "number" && declaredTimeout >= 1_000 ? declaredTimeout : 30_000);

  if (options.idempotencyKey) {
    const prior = await readJson<{ executionId: string }>(
      idempotencyPath(manifest.id, options.idempotencyKey),
    );
    if (prior?.executionId) {
      const existing = await readExecution(prior.executionId);
      // Failed or unverified runs are not successful cache hits. Resume may retry.
      if (existing && existing.verified && existing.outcome === "succeeded") return existing;
    }
  }

  const executionId = newId("exe");

  const { assertActionPlatformCompatible } = await import("@/lib/action-platform/os-local/platforms");
  const platformGate = assertActionPlatformCompatible(manifest);
  if (!platformGate.ok) {
    return buildFailedRecord(
      manifest,
      input,
      options,
      executionId,
      createdAt,
      [{ rule: "platform", passed: false, detail: platformGate.reason }],
      [platformGate.reason],
      platformGate.reason,
    );
  }

  const auth = authorizeAction(manifest, options);
  if (!auth.ok) {
    return buildFailedRecord(
      manifest,
      input,
      options,
      executionId,
      createdAt,
      [{ rule: "permission", passed: false, detail: auth.reason }],
      [auth.reason],
      auth.reason,
    );
  }

  const schema = validateActionInput(manifest, input);
  if (!schema.ok) {
    const detail = schema.errors.join("; ");
    return buildFailedRecord(
      manifest,
      input,
      options,
      executionId,
      createdAt,
      [{ rule: "input_schema", passed: false, detail }],
      [`input schema rejected: ${detail}`],
      detail,
    );
  }

  const needsConfirm = manifest.permissions.some((permission) => permission.requiresConfirmation);
  if (needsConfirm && input.confirmation !== true) {
    const detail = "confirmation=true 가 필요합니다. 저장되지 않은 작업이 있을 수 있습니다.";
    return buildFailedRecord(
      manifest,
      input,
      options,
      executionId,
      createdAt,
      [{ rule: "confirmation", passed: false, detail }],
      [detail],
      detail,
    );
  }

  const maxAttempts = manifest.recovery.maxAttempts;
  let last: Awaited<ReturnType<typeof runOnce>> | null = null;
  const recoveryAttempts: ExecutionRecord["recoveryAttempts"] = [];
  let timeoutError: string | null = null;
  let retryBlock: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      last = await executeOptionsStore.run(options, () =>
        withTimeout(runOnce(manifest, input, executionId, options), timeoutMs, "action runtime"),
      );
    } catch (error) {
      timeoutError = error instanceof Error ? error.message : "runtime error";
      last = {
        output: {},
        logs: [timeoutError],
        checks: [{ rule: "timeout", passed: false, detail: timeoutError }],
        artifact: null,
        fileName: null,
        table: null,
      };
    }
    const injected = options.injectFailureOnce === true && attempt === 1;
    if (injected && last) {
      last.checks = [...last.checks, { rule: "injected", passed: false, detail: "test injected a failed check" }];
    }
    const verified = Boolean(last && last.checks.length > 0 && last.checks.every((check) => check.passed));
    if (verified) break;
    if (attempt < maxAttempts) {
      const decision = allowsInProcessRetry(manifest);
      if (!decision.allow) {
        retryBlock = `in_process_retry_blocked:${decision.reason}`;
        last?.logs.push(retryBlock);
        break;
      }
      recoveryAttempts.push({
        attempt,
        reason: last?.checks.find((check) => !check.passed)?.detail ?? timeoutError ?? "verification failed",
      });
      last?.logs.push(`recovery ${manifest.recovery.strategy} attempt ${attempt + 1}`);
    }
  }

  const finishedAt = new Date().toISOString();
  const checks = last?.checks ?? [];
  const ran = Boolean(
    last &&
      (last.artifact ||
        last.output.rowCount != null ||
        last.output.accepted != null ||
        checks.length > 0),
  );
  const outcome = outcomeFromChecks(checks, ran);
  const verified = outcome === "succeeded";
  const failureReason = verified
    ? null
    : [failureReasonFrom(checks, last?.logs ?? []), retryBlock].filter(Boolean).join("; ");
  const evidenceId = newId("evd");
  const artifact = last?.artifact ?? null;
  const artifactSha256 = artifact ? createHash("sha256").update(artifact).digest("hex") : null;
  const safeInput = redactForEvidence(input);
  const safeOutput = redactForEvidence(last?.output ?? {});

  const evidence: EvidenceRecord = {
    id: evidenceId,
    executionId,
    actionId: manifest.id,
    actionVersion: manifest.version,
    createdAt,
    finishedAt,
    runtime: {
      adapter: manifest.runtimeRequirements.adapter,
      network: manifest.runtimeRequirements.network,
    },
    dataMode: (last?.output.dataMode === "live" ? "live" : "fixture") as "fixture" | "live",
    input: safeInput,
    output: safeOutput,
    checks,
    verified,
    outcome,
    failureReason,
    retried: recoveryAttempts.length > 0,
    recoveryAttempts,
    artifactSha256,
  };
  await writeEvidence(evidence);

  const record: ExecutionRecord = {
    id: executionId,
    actionId: manifest.id,
    actionVersion: manifest.version,
    status: outcome,
    outcome,
    verified,
    dataMode: evidence.dataMode,
    input: safeInput,
    output: safeOutput,
    logs: last?.logs ?? [],
    checks,
    recoveryAttempts,
    evidenceId,
    artifactFileName: last?.fileName ?? null,
    createdAt,
    finishedAt,
    creatorId: manifest.metadata.creatorId,
    runtimeAdapter: manifest.runtimeRequirements.adapter,
    failureReason,
    idempotencyKey: options.idempotencyKey ?? null,
  };
  await persistExecution(record, artifactSha256);

  if (options.idempotencyKey) {
    await writeJson(idempotencyPath(manifest.id, options.idempotencyKey), {
      executionId,
      actionId: manifest.id,
      at: createdAt,
    });
  }

  if (options.recordUsage !== false) {
    await recordUsage({
      id: newId("use"),
      actionId: manifest.id,
      version: manifest.version,
      actorId: options.actorId ?? "guest",
      creatorId: manifest.metadata.creatorId,
      verified,
      units: 1,
      at: createdAt,
    });
  }
  return record;
}

async function persistExecution(record: ExecutionRecord, sha256: string | null): Promise<void> {
  await writeJson(path.join(platformRoot(), "executions", `${record.id}.json`), {
    ...record,
    artifactSha256: sha256,
  });
}

export async function readExecution(
  id: string,
): Promise<(ExecutionRecord & { artifactSha256?: string | null }) | null> {
  return readJson(path.join(platformRoot(), "executions", `${safeSegment(id)}.json`));
}

export async function readEvidence(id: string): Promise<EvidenceRecord | null> {
  return readJson(path.join(platformRoot(), "evidence", `${safeSegment(id)}.json`));
}

export function artifactPath(executionId: string): string {
  return path.join(platformRoot(), "artifacts", `${safeSegment(executionId)}.xlsx`);
}
