"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnMappingRow, DataPackageRecord, DataGridPage } from "@/lib/data-pool/workspace/types";
import { STUDIO_ACTIVE_PACKAGE_KEY } from "@/components/action-platform/studio/types/studio-ui";
import { STANDARD_SCHEMA_CATALOG, type StandardSchemaField } from "@/lib/data-pool/workspace/schema-catalog";

const STEPS = [
  "Data Upload",
  "Data Analysis",
  "Mapping Setup",
  "Validation",
  "Registration",
] as const;

type AutoStatus = DataPackageRecord["schemaMapper"] extends infer S
  ? S extends { autoMappingStatus: infer A }
    ? A
    : string
  : string;

export function SchemaMapperWorkspace({
  projectId,
  onGoData,
}: {
  projectId: string;
  onGoData?: () => void;
}) {
  const [packageId, setPackageId] = useState<string | null>(null);
  const [pkg, setPkg] = useState<DataPackageRecord | null>(null);
  const [grid, setGrid] = useState<DataGridPage | null>(null);
  const [draftRows, setDraftRows] = useState<ColumnMappingRow[]>([]);
  const [selectedRow, setSelectedRow] = useState<ColumnMappingRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantLog, setAssistantLog] = useState<string[]>([]);
  const [showApproveModal, setShowApproveModal] = useState(false);

  useEffect(() => {
    const stored = typeof window !== "undefined" ? sessionStorage.getItem(STUDIO_ACTIVE_PACKAGE_KEY) : null;
    if (stored) setPackageId(stored);
  }, []);

  const reload = useCallback(async (id: string) => {
    const res = await fetch(`/api/platform/data-pool/datasets/${id}/schema`);
    const json = (await res.json()) as { ok: boolean; package?: DataPackageRecord };
    if (json.ok && json.package) {
      setPkg(json.package);
      setDraftRows(json.package.schemaMapper?.draftRows ?? []);
    }
    const gridRes = await fetch(`/api/platform/data-pool/datasets/${id}/grid?page=1&pageSize=20`);
    const gridJson = (await gridRes.json()) as { ok: boolean; grid?: DataGridPage };
    if (gridJson.ok && gridJson.grid) setGrid(gridJson.grid);
  }, []);

  useEffect(() => {
    if (packageId) void reload(packageId);
  }, [packageId, reload]);

  const mappedCount = draftRows.filter((row) => !row.excluded && row.standardFieldId).length;
  const progressPct = draftRows.length ? Math.round((mappedCount / draftRows.length) * 1000) / 10 : 0;

  const stepIndex = useMemo(() => {
    if (!pkg) return 0;
    if (pkg.lifecycle === "published" || pkg.lifecycle === "canonical") return 4;
    if (pkg.lifecycle === "validated") return 3;
    if (pkg.lifecycle === "mapped" || pkg.schemaMapper?.autoMappingStatus === "approved") return 2;
    if (pkg.parsed) return 1;
    return 0;
  }, [pkg]);

  async function apiPost(path: string, body?: unknown) {
    if (!packageId) throw new Error("dataset not selected");
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/platform/data-pool/datasets/${packageId}/schema/${path}`, {
        method: "POST",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await res.json()) as { ok: boolean; package?: DataPackageRecord; message?: string };
      if (!json.ok) throw new Error(json.message ?? path);
      if (json.package) {
        setPkg(json.package);
        setDraftRows(json.package.schemaMapper?.draftRows ?? draftRows);
      }
      await reload(packageId);
      return json.package;
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!packageId) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/data-pool/datasets/${packageId}/schema/draft`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draftRows, actorId: "studio" }),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (!json.ok) throw new Error(json.message ?? "save");
      setMessage("저장됨 (Draft — 승인 전)");
      await reload(packageId);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "save failed");
    } finally {
      setBusy(false);
    }
  }

  function updateRow(index: number, patch: Partial<ColumnMappingRow>) {
    setDraftRows((rows) =>
      rows.map((row, i) =>
        i === index ? { ...row, ...patch, source: patch.standardFieldId ? "manual" : row.source } : row,
      ),
    );
  }

  function applyAssistantCommand(text: string) {
    const lower = text.toLowerCase();
    if (/매출/.test(text) && /revenue|매출/.test(lower)) {
      setDraftRows((rows) =>
        rows.map((row) =>
          /매출|revenue/i.test(row.sourceColumn)
            ? { ...row, standardFieldId: "revenue", unit: "KRW", source: "manual", confidence: null }
            : row,
        ),
      );
      setAssistantLog((log) => [...log, "Draft: 매출 계열 → revenue (확인 후 저장·승인)"]);
      return;
    }
    setAssistantLog((log) => [...log, "지원 명령: 매출액을 revenue에 연결해줘 / 검증 실행 / 매핑 제안"]);
  }

  if (!packageId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#08080c] p-8 text-center">
        <p className="text-sm text-zinc-400">Schema Mapper — 데이터셋을 선택하세요.</p>
        <button
          type="button"
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm text-white"
          onClick={onGoData}
        >
          Data Workspace에서 업로드
        </button>
      </div>
    );
  }

  const autoStatus = (pkg?.schemaMapper?.autoMappingStatus ?? "not_started") as AutoStatus;
  const statusLabel: Record<string, string> = {
    not_started: "Not Started",
    analyzing: "Analyzing",
    suggested: "Suggested",
    needs_review: "Needs Review",
    approved: "Approved",
    failed: "Failed",
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#08080c] text-zinc-100">
      <header className="border-b border-white/10 px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Schema Mapper</h2>
            <p className="text-[11px] text-zinc-500">
              {pkg?.originalFileName ?? packageId} · project {projectId}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-400">
              AI: {statusLabel[String(autoStatus)] ?? autoStatus}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveDraft()}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] hover:bg-white/5 disabled:opacity-40"
            >
              Save
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void apiPost("validate").then(() => setMessage("검증 완료"))}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] hover:bg-white/5 disabled:opacity-40"
            >
              Run Validation
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowApproveModal(true)}
              className="rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-40"
            >
              Approve and Next
            </button>
          </div>
        </div>
        <ol className="mt-3 flex flex-wrap gap-2">
          {STEPS.map((label, index) => (
            <li
              key={label}
              className={`rounded-full px-2 py-0.5 text-[10px] ${
                index <= stepIndex ? "bg-violet-500/30 text-violet-100" : "bg-black/40 text-zinc-600"
              }`}
            >
              {index + 1}. {label}
            </li>
          ))}
        </ol>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[1fr_1fr_16rem]">
        <section className="border-b border-white/10 p-3 xl:border-b-0 xl:border-r">
          <PreviewPanel pkg={pkg} grid={grid} packageId={packageId} onSheetChange={(name) => void apiPost("sheet", { sheetName: name })} />
        </section>

        <section className="border-b border-white/10 p-3 xl:border-b-0 xl:border-r">
          <MappingPanel
            rows={draftRows}
            busy={busy}
            progressPct={progressPct}
            onSelect={setSelectedRow}
            onChange={updateRow}
            onRemap={(mode) => void apiPost("suggest", { mode, preserveManual: mode === "refresh_ai" })}
          />
          <HistoryPanel history={pkg?.schemaMapper?.mappingHistory ?? []} />
        </section>

        <aside className="p-3">
          <InspectorPanel row={selectedRow} />
          <QualityPanel quality={pkg?.schemaMapper?.quality} validation={pkg?.validation} />
        </aside>
      </div>

      <AssistantBar
        input={assistantInput}
        setInput={setAssistantInput}
        log={assistantLog}
        onRun={() => applyAssistantCommand(assistantInput)}
        onApprove={() => setShowApproveModal(true)}
        chips={["매출액을 revenue에 연결해줘", "매핑되지 않은 컬럼 분석해줘", "검증 실행"]}
        onChip={(chip) => {
          setAssistantInput(chip);
          applyAssistantCommand(chip);
        }}
      />

      {message ? <p className="px-4 pb-2 text-[11px] text-zinc-500">{message}</p> : null}

      {showApproveModal ? (
        <ApproveModal
          pkg={pkg}
          mappedCount={mappedCount}
          total={draftRows.length}
          onClose={() => setShowApproveModal(false)}
          onConfirm={async () => {
            await apiPost("approve", { approved: true, actorId: "studio" });
            setShowApproveModal(false);
            setMessage("매핑 승인됨 — Canonical 등록은 Data Workspace에서 별도 승인");
          }}
        />
      ) : null}
    </div>
  );
}

function PreviewPanel({
  pkg,
  grid,
  packageId,
  onSheetChange,
}: {
  pkg: DataPackageRecord | null;
  grid: DataGridPage | null;
  packageId: string;
  onSheetChange: (name: string) => void;
}) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase text-zinc-500">Raw Data Preview</p>
      <button
        type="button"
        className="mt-1 text-left text-xs text-violet-300 hover:underline"
        onClick={() => window.open(`/api/platform/data-pool/datasets/${packageId}`, "_blank")}
      >
        {pkg?.originalFileName ?? "file"}
      </button>
      {pkg?.schemaMapper?.sheetNames && pkg.schemaMapper.sheetNames.length > 1 ? (
        <select
          className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px]"
          value={pkg.schemaMapper.activeSheet}
          onChange={(event) => onSheetChange(event.target.value)}
        >
          {pkg.schemaMapper.sheetNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      ) : null}
      <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-white/10">
        <table className="w-full text-[10px]">
          <thead className="sticky top-0 bg-[#12121a] text-zinc-500">
            <tr>
              {(grid?.columns ?? []).map((col) => (
                <th key={col.name} className="px-2 py-1 text-left">
                  {col.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(grid?.rows ?? []).slice(0, 8).map((row, index) => (
              <tr key={index} className="border-t border-white/5">
                {(grid?.columns ?? []).map((col) => (
                  <td key={col.name} className="px-2 py-1 tabular-nums text-zinc-400">
                    {row[col.name] === null ? "∅" : String(row[col.name])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MappingPanel({
  rows,
  busy,
  progressPct,
  onSelect,
  onChange,
  onRemap,
}: {
  rows: ColumnMappingRow[];
  busy: boolean;
  progressPct: number;
  onSelect: (row: ColumnMappingRow) => void;
  onChange: (index: number, patch: Partial<ColumnMappingRow>) => void;
  onRemap: (mode: "refresh_ai" | "remap_all") => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-semibold uppercase text-zinc-500">AI Suggested Mapping</p>
        <div className="flex gap-1">
          <button
            type="button"
            disabled={busy}
            className="text-[10px] text-zinc-400 hover:text-white"
            onClick={() => onRemap("refresh_ai")}
          >
            AI 제안 갱신
          </button>
          <button
            type="button"
            disabled={busy}
            className="text-[10px] text-zinc-400 hover:text-white"
            onClick={() => {
              if (window.confirm("수동 수정을 덮어씁니다. 전체 재매핑?")) onRemap("remap_all");
            }}
          >
            Remap All
          </button>
        </div>
      </div>
      <p className="mt-1 text-[10px] text-zinc-600">{progressPct}% mapped · {rows.length} columns</p>
      <ul className="mt-2 max-h-52 space-y-2 overflow-auto">
        {rows.map((row, index) => (
          <li
            key={row.sourceColumn}
            className="rounded-lg border border-white/10 bg-black/20 p-2 text-[11px]"
            onClick={() => onSelect(row)}
          >
            <div className="flex justify-between gap-2">
              <span className="text-zinc-300">{row.sourceColumn}</span>
              {row.confidence !== null ? (
                <span className="text-emerald-400/80">{row.confidence}%</span>
              ) : (
                <span className="text-zinc-600">manual</span>
              )}
            </div>
            <select
              className="mt-1 w-full rounded border border-white/10 bg-[#0e0e12] px-1 py-0.5 text-[10px]"
              value={row.standardFieldId ?? ""}
              onChange={(event) =>
                onChange(index, {
                  standardFieldId: event.target.value || null,
                  excluded: false,
                })
              }
            >
              <option value="">— 표준 필드 —</option>
              {STANDARD_SCHEMA_CATALOG.map((field: StandardSchemaField) => (
                <option key={field.id} value={field.id}>
                  {field.id} ({field.category})
                </option>
              ))}
            </select>
            <label className="mt-1 flex items-center gap-1 text-[10px] text-zinc-500">
              <input
                type="checkbox"
                checked={row.excluded}
                onChange={(event) => onChange(index, { excluded: event.target.checked })}
              />
              매핑 제외
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HistoryPanel({
  history,
}: {
  history: NonNullable<DataPackageRecord["schemaMapper"]>["mappingHistory"];
}) {
  return (
    <div className="mt-4 border-t border-white/10 pt-2">
      <p className="text-[10px] font-semibold text-zinc-500">Mapping History</p>
      <ul className="mt-1 max-h-20 space-y-1 overflow-auto text-[9px] text-zinc-600">
        {(history ?? []).slice(0, 5).map((entry, index) => (
          <li key={index}>
            {entry.at.slice(11, 19)} · {entry.source} · {entry.column} · {entry.reason ?? entry.after}
          </li>
        ))}
      </ul>
    </div>
  );
}

function InspectorPanel({ row }: { row: ColumnMappingRow | null }) {
  if (!row) return <p className="text-[11px] text-zinc-600">매핑 행을 선택하세요.</p>;
  const field = row.standardFieldId
    ? STANDARD_SCHEMA_CATALOG.find((f) => f.id === row.standardFieldId)
    : undefined;
  return (
    <div className="rounded-xl border border-white/10 p-2 text-[11px]">
      <p className="font-medium text-zinc-300">Inspector</p>
      <p className="mt-1 text-zinc-500">Original: {row.sourceColumn}</p>
      <p className="text-zinc-500">Canonical: {row.standardFieldId ?? "—"}</p>
      <p className="text-zinc-500">AI confidence: {row.confidence ?? "n/a"}</p>
      <p className="text-zinc-500">Source: {row.source}</p>
      {field ? <p className="mt-2 text-zinc-600">{field.description}</p> : null}
    </div>
  );
}

function QualityPanel({
  quality,
  validation,
}: {
  quality: DataPackageRecord["schemaMapper"] extends { quality: infer Q } ? Q : null;
  validation: DataPackageRecord["validation"];
}) {
  return (
    <div className="mt-3 rounded-xl border border-white/10 p-2">
      <p className="text-[10px] font-semibold text-zinc-500">Data Quality</p>
      {quality ? (
        <p className="mt-1 text-2xl font-semibold text-emerald-400">{quality.scorePercent}%</p>
      ) : (
        <p className="mt-1 text-[11px] text-zinc-600">Run Validation</p>
      )}
      {quality ? (
        <ul className="mt-2 space-y-0.5 text-[10px] text-zinc-500">
          <li>Missing: {quality.missingValues}</li>
          <li>Duplicates: {quality.duplicates}</li>
          <li>Format errors: {quality.formatErrors}</li>
          <li>Outliers: {quality.outliers}</li>
        </ul>
      ) : null}
      {validation ? (
        <p className="mt-2 text-[10px] text-zinc-400">Validation: {validation.status}</p>
      ) : null}
    </div>
  );
}

function AssistantBar({
  input,
  setInput,
  log,
  onRun,
  onApprove,
  chips,
  onChip,
}: {
  input: string;
  setInput: (v: string) => void;
  log: string[];
  onRun: () => void;
  onApprove: () => void;
  chips: string[];
  onChip: (chip: string) => void;
}) {
  return (
    <footer className="border-t border-white/10 bg-[#0c0c10] p-3">
      <p className="text-[10px] font-semibold text-violet-300">Rimvio AI Assistant</p>
      <ul className="mt-1 max-h-16 space-y-0.5 overflow-auto text-[10px] text-zinc-500">
        {log.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap gap-1">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-400"
            onClick={() => onChip(chip)}
          >
            {chip}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask anything…"
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[11px]"
        />
        <button type="button" className="rounded-lg bg-violet-600 px-3 py-1 text-[11px] text-white" onClick={onRun}>
          Run
        </button>
        <button type="button" className="rounded-lg border border-white/10 px-2 py-1 text-[11px]" onClick={onApprove}>
          승인
        </button>
      </div>
    </footer>
  );
}

function ApproveModal({
  pkg,
  mappedCount,
  total,
  onClose,
  onConfirm,
}: {
  pkg: DataPackageRecord | null;
  mappedCount: number;
  total: number;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const unmapped = total - mappedCount;
  const canApprove = mappedCount > 0 && pkg?.validation?.status !== "fail";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#12121a] p-4">
        <h3 className="text-sm font-semibold">매핑 승인</h3>
        <ul className="mt-3 space-y-1 text-[11px] text-zinc-400">
          <li>Dataset: {pkg?.name}</li>
          <li>Mapped: {mappedCount} / {total}</li>
          <li>Unmapped: {unmapped}</li>
          <li>Validation: {pkg?.validation?.status ?? "not run"}</li>
        </ul>
        {pkg?.validation?.status === "fail" ? (
          <p className="mt-2 text-[11px] text-red-300">검증 실패 — 승인 불가</p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="rounded-lg px-3 py-1 text-[11px] text-zinc-400" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            disabled={!canApprove}
            className="rounded-lg bg-blue-600 px-3 py-1 text-[11px] text-white disabled:opacity-40"
            onClick={() => void onConfirm()}
          >
            승인
          </button>
        </div>
      </div>
    </div>
  );
}
