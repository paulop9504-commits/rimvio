"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { UnifiedLifecycle, UnifiedResourceRecord, UnifiedResourceType } from "@/lib/unified-resource/types";

const FILTERS: Array<{ id: "all" | UnifiedResourceType; label: string }> = [
  { id: "all", label: "All" },
  { id: "product", label: "Products" },
  { id: "service", label: "Services" },
  { id: "action", label: "Actions" },
  { id: "tool", label: "Tools" },
  { id: "agent", label: "Agents" },
  { id: "data", label: "Data" },
  { id: "knowledge", label: "Knowledge" },
];

export function MyResourcesClient() {
  const [rows, setRows] = useState<UnifiedResourceRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/platform/unified-resources?creatorId=guest");
        const json = (await res.json()) as { ok: boolean; resources?: UnifiedResourceRecord[] };
        if (!json.ok) throw new Error("load failed");
        setRows(json.resources ?? []);
      } catch {
        setError("리소스를 불러오지 못했습니다.");
        setRows([]);
      }
    })();
  }, []);

  const visible = useMemo(() => {
    if (!rows) return [];
    if (filter === "all") return rows;
    return rows.filter((row) => row.resourceType === filter);
  }, [rows, filter]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">Hub</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-zinc-50">My Resources</h1>
          <p className="mt-1 text-sm text-zinc-500">게시한 자원과 초안을 한곳에서 봅니다. 유형마다 편집기는 다릅니다.</p>
        </div>
        <Link
          href="/hub/resources/new"
          className="rounded-xl bg-violet-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-400"
        >
          Create Resource
        </Link>
      </div>

      <div className="mt-6 flex flex-wrap gap-1.5">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`rounded-full px-3 py-1 text-[12px] ${
              filter === item.id ? "bg-white/15 text-zinc-50" : "bg-white/[0.04] text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {item.label}
            {rows ? ` (${item.id === "all" ? rows.length : rows.filter((r) => r.resourceType === item.id).length})` : ""}
          </button>
        ))}
      </div>

      {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}
      {rows === null ? <div className="mt-8 h-32 animate-pulse rounded-2xl bg-white/[0.04]" /> : null}
      {rows && visible.length === 0 ? (
        <p className="mt-10 text-sm text-zinc-500">아직 리소스가 없습니다. Create Resource로 유형을 고르세요.</p>
      ) : null}

      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {visible.map((row) => (
          <li key={row.resourceId}>
            <Link
              href={`/hub/resources/${row.resourceId}`}
              className="block rounded-2xl border border-white/10 bg-[#12141b] p-4 hover:border-white/20"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-wide text-zinc-500">{row.resourceType}</span>
                <StatusChip status={row.status} />
              </div>
              <p className="mt-2 font-medium text-zinc-100">{row.title}</p>
              <p className="mt-1 line-clamp-2 text-[12px] text-zinc-500">{row.description || "설명 없음"}</p>
              {row.payload.kind === "product" && row.payload.product.priceKrw != null ? (
                <p className="mt-2 text-sm text-zinc-200">{row.payload.product.priceKrw.toLocaleString("ko-KR")}원</p>
              ) : null}
              <p className="mt-3 text-[11px] text-zinc-600">
                v{row.version} · {row.visibility} · {new Date(row.updatedAt).toLocaleString("ko-KR")}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusChip({ status }: { status: UnifiedLifecycle }) {
  return (
    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">{status}</span>
  );
}
