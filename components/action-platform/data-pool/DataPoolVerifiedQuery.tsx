"use client";

import { useState } from "react";

type QueryResult = {
  facts: Array<{
    id: string;
    metricId: string;
    value: number;
    unit: string;
    period: string | null;
    version: string;
    sourceId: string;
  }>;
  derived: Array<{ metricId: string; value: number; formula: string }>;
  missing: string[];
};

export function DataPoolVerifiedQuery({ compact = false }: { compact?: boolean }) {
  const [entityName, setEntityName] = useState("삼성전자");
  const [period, setPeriod] = useState("2026-Q3");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function seedDemo() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/platform/data-pool/seed-demo", { method: "POST" });
      const json = (await res.json()) as { ok: boolean; message?: string };
      setMessage(json.ok ? "데모 시드 완료 (가상 수치)" : json.message ?? "시드 실패");
    } finally {
      setBusy(false);
    }
  }

  async function runQuery() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/platform/data-pool/query", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          entityName,
          period: period || undefined,
          metricIds: ["revenue", "operating_income", "operating_margin"],
          requireVerified: true,
        }),
      });
      const json = (await res.json()) as { ok: boolean; result?: QueryResult; message?: string };
      if (!json.ok || !json.result) {
        setMessage(json.message ?? "조회 실패");
        setResult(null);
        return;
      }
      setResult(json.result);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={compact ? "space-y-3" : "rounded-2xl bg-white p-4 shadow-sm"}>
      {!compact ? (
        <p className="text-sm text-zinc-500">검증된 사실만 조회합니다. 미검증 데이터는 Canonical에 섞이지 않습니다.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void seedDemo()}
          className={
            compact
              ? "rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-50"
              : "rounded-full bg-zinc-100 px-4 py-2 text-sm font-medium hover:bg-zinc-200 disabled:opacity-50"
          }
        >
          데모 시드
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runQuery()}
          className={
            compact
              ? "rounded-lg bg-violet-600 px-2 py-1 text-[11px] text-white disabled:opacity-50"
              : "rounded-full bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
          }
        >
          Verified 조회
        </button>
      </div>
      <div className={`grid gap-3 ${compact ? "" : "mt-4 sm:grid-cols-2"}`}>
        <label className="text-sm">
          <span className={compact ? "text-[10px] text-zinc-500" : "text-zinc-500"}>Entity</span>
          <input
            value={entityName}
            onChange={(event) => setEntityName(event.target.value)}
            className={
              compact
                ? "mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[11px] text-zinc-200"
                : "mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2"
            }
          />
        </label>
        <label className="text-sm">
          <span className={compact ? "text-[10px] text-zinc-500" : "text-zinc-500"}>Period</span>
          <input
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            className={
              compact
                ? "mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[11px] text-zinc-200"
                : "mt-1 w-full rounded-xl border border-zinc-200 px-3 py-2"
            }
          />
        </label>
      </div>
      {message ? <p className={`text-sm ${compact ? "text-zinc-400" : "text-zinc-600"}`}>{message}</p> : null}
      {result ? (
        <div className={compact ? "text-[11px] text-zinc-400" : "mt-4"}>
          <p className="font-medium text-zinc-500">Canonical facts</p>
          <ul className="mt-2 space-y-1">
            {result.facts.map((fact) => (
              <li key={fact.id} className="flex justify-between gap-2">
                <span>
                  {fact.metricId} · {fact.period ?? "point"}
                </span>
                <span className="tabular-nums text-zinc-200">
                  {fact.value} {fact.unit}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}