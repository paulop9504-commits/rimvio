"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DataGridPage, DataPackageRecord } from "@/lib/data-pool/workspace/types";
import { LIFECYCLE_ORDER } from "@/lib/data-pool/workspace/types";
import { DataPoolVerifiedQuery } from "@/components/action-platform/data-pool/DataPoolVerifiedQuery";
import { STUDIO_ACTIVE_PACKAGE_KEY } from "@/components/action-platform/studio/types/studio-ui";

const LIFECYCLE_LABEL: Record<string, string> = {
  uploaded: "Uploaded",
  parsed: "Parsed",
  mapped: "Mapped",
  validated: "Validated",
  canonical: "Canonical",
  published: "Published",
};

export function DataWorkspaceStudio({
  projectId,
  ownerId = "guest",
  onOpenSchemaMapper,
}: {
  projectId: string;
  ownerId?: string;
  onOpenSchemaMapper?: (packageId: string) => void;
}) {
  const [packages, setPackages] = useState<DataPackageRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pkg, setPkg] = useState<DataPackageRecord | null>(null);
  const [grid, setGrid] = useState<DataGridPage | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [license, setLicense] = useState("internal-demo");
  const [sourceLabel, setSourceLabel] = useState("creator upload");

  const selected = pkg;

  const reloadList = useCallback(async () => {
    const res = await fetch(`/api/platform/data-pool/datasets?ownerId=${encodeURIComponent(ownerId)}`);
    const json = (await res.json()) as { ok: boolean; packages?: DataPackageRecord[] };
    if (json.ok && json.packages) {
      setPackages(json.packages);
      if (!selectedId && json.packages[0]) setSelectedId(json.packages[0].id);
    }
  }, [ownerId, selectedId]);

  const reloadPackage = useCallback(async (id: string) => {
    const res = await fetch(`/api/platform/data-pool/datasets/${id}`);
    const json = (await res.json()) as { ok: boolean; package?: DataPackageRecord };
    if (json.ok && json.package) setPkg(json.package);
  }, []);

  const reloadGrid = useCallback(
    async (id: string) => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: "50",
        search,
      });
      const res = await fetch(`/api/platform/data-pool/datasets/${id}/grid?${params}`);
      const json = (await res.json()) as { ok: boolean; grid?: DataGridPage; message?: string };
      if (json.ok && json.grid) setGrid(json.grid);
      else setGrid(null);
    },
    [page, search],
  );

  useEffect(() => {
    void reloadList();
  }, [reloadList]);

  useEffect(() => {
    if (!selectedId) return;
    void reloadPackage(selectedId);
    void reloadGrid(selectedId);
  }, [selectedId, reloadPackage, reloadGrid]);

  async function upload(file: File) {
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("ownerId", ownerId);
      form.set("license", license);
      form.set("sourceLabel", sourceLabel);
      const res = await fetch("/api/platform/data-pool/datasets", { method: "POST", body: form });
      const json = (await res.json()) as { ok: boolean; package?: DataPackageRecord; message?: string };
      if (!json.ok || !json.package) throw new Error(json.message ?? "upload failed");
      setSelectedId(json.package.id);
      await reloadList();
      setMessage(`업로드됨 · 원본 보존 (${json.package.originalFileName})`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function action(path: string, body?: unknown) {
    if (!selectedId) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/platform/data-pool/datasets/${selectedId}/${path}`, {
        method: "POST",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await res.json()) as { ok: boolean; package?: DataPackageRecord; message?: string };
      if (!json.ok) throw new Error(json.message ?? path);
      if (json.package) setPkg(json.package);
      await reloadList();
      await reloadGrid(selectedId);
      setMessage(`${path} 완료`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : path);
    } finally {
      setBusy(false);
    }
  }

  async function autoMap() {
    if (!selectedId) return;
    const res = await fetch(`/api/platform/data-pool/datasets/${selectedId}/map`);
    const json = (await res.json()) as { ok: boolean; suggested?: Record<string, string> };
    if (json.ok && json.suggested) {
      await action("map", { columnMapping: json.suggested });
    }
  }

  const lifecycleIndex = useMemo(
    () => (selected ? LIFECYCLE_ORDER.indexOf(selected.lifecycle) : -1),
    [selected],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#0b0b0f]">
      <header className="border-b border-white/10 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-zinc-100">데이터 작업장</p>
            <p className="text-[10px] text-zinc-500">
              {selected ? `${selected.name} · v${selected.version}` : "데이터셋 선택"} · project {projectId}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <label className="cursor-pointer rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5">
              Upload
              <input
                type="file"
                accept=".csv,.xlsx"
                className="hidden"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </label>
            <button
              type="button"
              disabled={busy || !selectedId}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-40"
              onClick={() => void action("parse")}
            >
              Parse
            </button>
            <button
              type="button"
              disabled={!selectedId || !pkg?.parsed}
              className="rounded-lg border border-blue-500/40 px-2 py-1 text-[11px] text-blue-100 hover:bg-blue-500/10 disabled:opacity-40"
              onClick={() => {
                if (!selectedId) return;
                sessionStorage.setItem(STUDIO_ACTIVE_PACKAGE_KEY, selectedId);
                onOpenSchemaMapper?.(selectedId);
              }}
            >
              Schema Mapper
            </button>
            <button
              type="button"
              disabled={busy || !selectedId}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-40"
              onClick={() => void autoMap()}
            >
              Map (AI 제안)
            </button>
            <button
              type="button"
              disabled={busy || !selectedId}
              className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-40"
              onClick={() => void action("validate")}
            >
              Validate
            </button>
            <button
              type="button"
              disabled={busy || !selectedId || selected?.lifecycle !== "validated"}
              className="rounded-lg border border-amber-500/40 px-2 py-1 text-[11px] text-amber-100 hover:bg-amber-500/10 disabled:opacity-40"
              onClick={() => {
                if (window.confirm("Canonical 등록 — Data Pool에 관측을 기록합니다. 승인하시겠습니까?")) {
                  void action("canonicalize", { approved: true, actorId: ownerId });
                }
              }}
            >
              Canonicalize
            </button>
            <button
              type="button"
              disabled={busy || !selectedId || !selected?.canonical}
              className="rounded-lg bg-violet-600 px-2 py-1 text-[11px] text-white hover:bg-violet-500 disabled:opacity-40"
              onClick={() => {
                if (window.confirm("Hub 라이브러리에 등록합니다 (기본 private). 승인?")) {
                  void action("publish", { approved: true, actorId: ownerId, visibility: "private" });
                }
              }}
            >
              Publish
            </button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1">
          {LIFECYCLE_ORDER.map((step, index) => {
            const active = lifecycleIndex >= index;
            const current = selected?.lifecycle === step;
            return (
              <span
                key={step}
                className={`rounded-full px-2 py-0.5 text-[10px] ${
                  current
                    ? "bg-violet-500 text-white"
                    : active
                      ? "bg-white/10 text-zinc-300"
                      : "bg-black/30 text-zinc-600"
                }`}
              >
                {LIFECYCLE_LABEL[step]}
              </span>
            );
          })}
        </div>
        {message ? <p className="mt-2 text-[11px] text-zinc-400">{message}</p> : null}
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[12rem_minmax(0,1fr)_16rem]">
        <aside className="border-b border-white/10 p-2 lg:border-b-0 lg:border-r">
          <p className="px-1 text-[10px] font-semibold uppercase text-zinc-500">데이터셋</p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto lg:max-h-none">
            {packages.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(row.id)}
                  className={`w-full rounded-lg px-2 py-1.5 text-left text-[11px] ${
                    row.id === selectedId ? "bg-violet-500/20 text-violet-100" : "text-zinc-400 hover:bg-white/5"
                  }`}
                >
                  <span className="block truncate">{row.name}</span>
                  <span className="text-[9px] text-zinc-600">{row.lifecycle}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-2 border-t border-white/10 pt-2">
            <label className="block text-[10px] text-zinc-500">
              License
              <input
                value={license}
                onChange={(e) => setLicense(e.target.value)}
                className="mt-1 w-full rounded border border-white/10 bg-black/30 px-1.5 py-1 text-[10px] text-zinc-300"
              />
            </label>
            <label className="block text-[10px] text-zinc-500">
              출처
              <input
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                className="mt-1 w-full rounded border border-white/10 bg-black/30 px-1.5 py-1 text-[10px] text-zinc-300"
              />
            </label>
          </div>
        </aside>

        <main className="flex min-h-0 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="검색…"
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-200"
            />
            <span className="text-[10px] text-zinc-500">
              {grid ? `${grid.page}/${grid.totalPages} · ${grid.totalRows} rows` : "—"}
            </span>
            <button
              type="button"
              disabled={!grid || page <= 1}
              className="text-[10px] text-zinc-400 disabled:opacity-40"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              이전
            </button>
            <button
              type="button"
              disabled={!grid || page >= grid.totalPages}
              className="text-[10px] text-zinc-400 disabled:opacity-40"
              onClick={() => setPage((p) => p + 1)}
            >
              다음
            </button>
            <a
              href={selected ? `/api/platform/data-pool/datasets/${selected.id}` : "#"}
              className="ml-auto text-[10px] text-violet-300 hover:underline"
            >
              원본 메타
            </a>
          </div>
          <DataGridTable grid={grid} />
        </main>

        <aside className="border-t border-white/10 p-3 lg:border-l lg:border-t-0">
          <p className="text-[10px] font-semibold uppercase text-zinc-500">검증 · AI</p>
          <ValidationPanel pkg={selected} />
          <button
            type="button"
            className="mt-3 w-full rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-zinc-400 hover:bg-white/5"
            onClick={() => {
              if (selected && !selected.columnMapping) void autoMap();
            }}
          >
            AI: 컬럼 매핑 제안
          </button>
          <div className="mt-4 border-t border-white/10 pt-3">
            <DataPoolVerifiedQuery compact />
          </div>
        </aside>
      </div>
    </div>
  );
}

function DataGridTable({ grid }: { grid: DataGridPage | null }) {
  if (!grid) {
    return <p className="p-4 text-sm text-zinc-600">CSV를 업로드하고 Parse 하세요.</p>;
  }
  const columns = grid.columns.map((col) => col.name);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full border-collapse text-left text-[11px]">
        <thead className="sticky top-0 bg-[#12121a] text-zinc-400">
          <tr>
            {columns.map((col) => {
              const meta = grid.columns.find((c) => c.name === col);
              return (
                <th key={col} className="border-b border-white/10 px-2 py-2 font-medium">
                  <span>{col}</span>
                  {meta ? (
                    <span className="ml-1 text-[9px] text-zinc-600">
                      {meta.inferredType}
                      {meta.nullCount > 0 ? ` · ∅${meta.nullCount}` : ""}
                      {meta.duplicateCount > 0 ? ` · dup${meta.duplicateCount}` : ""}
                    </span>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-white/5 hover:bg-white/[0.02]">
              {columns.map((col) => {
                const value = row[col];
                const missing = value === null || value === "";
                return (
                  <td
                    key={col}
                    className={`px-2 py-1 tabular-nums ${missing ? "bg-amber-500/10 text-amber-200/80" : "text-zinc-300"}`}
                  >
                    {missing ? "∅" : String(value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ValidationPanel({ pkg }: { pkg: DataPackageRecord | null }) {
  if (!pkg?.validation) {
    return <p className="mt-2 text-[11px] text-zinc-600">Validate 실행 후 결과가 표시됩니다.</p>;
  }
  return (
    <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-[10px]">
      {pkg.validation.checks.map((check) => (
        <li key={check.rule} className={check.passed ? "text-emerald-400/90" : "text-red-300"}>
          {check.passed ? "✓" : "✗"} {check.rule}: {check.detail}
        </li>
      ))}
    </ul>
  );
}