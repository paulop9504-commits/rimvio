"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ListingPills, useNetworkListings } from "@/components/action-platform/network/hub-network";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type Card = {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  creatorId: string;
  dataMode: "fixture" | "live";
  stats: { runs: number; verified: number; successRate: number | null };
};

export function HubBrowser() {
  const [actions, setActions] = useState<Card[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const network = useNetworkListings();

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/platform/hub/actions")
      .then((response) => response.json())
      .then((body: { actions?: Card[] }) => {
        if (!cancelled) setActions(body.actions ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("Hub를 불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = (actions ?? []).filter((action) => {
    const hay = `${action.name} ${action.description} ${action.category}`.toLowerCase();
    return hay.includes(query.trim().toLowerCase());
  });

  return (
    <div className="min-h-dvh bg-[#f6f7f9] text-zinc-900">
      <PlatformNav active="hub" />
      <main className="mx-auto max-w-5xl px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Hub</h1>
            <p className="mt-2 text-sm text-zinc-500">Agent가 검색해서 실행할 수 있는 Action입니다.</p>
          </div>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="검색"
            className="h-10 w-full max-w-xs rounded-full border border-black/10 bg-white px-4 text-sm outline-none"
          />
        </div>
        {error ? <p className="mt-6 text-sm text-red-600">{error}</p> : null}
        {actions === null && !error ? <div className="mt-8 h-28 animate-pulse rounded-3xl bg-white" /> : null}
        {actions && visible.length === 0 ? <p className="mt-8 text-sm text-zinc-500">해당하는 Action이 없습니다.</p> : null}
        <ul className="mt-8 grid gap-3 sm:grid-cols-2">
          {visible.map((action) => (
            <li key={action.id}>
              <Link href={`/platform/hub/${encodeURIComponent(action.id)}`} className="block rounded-3xl bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-medium">{action.name}</h2>
                  <span className="rounded-full bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                    {action.dataMode === "fixture" ? "샘플" : "live"}
                  </span>
                </div>
                <p className="mt-2 line-clamp-3 text-sm leading-6 text-zinc-500">{action.description}</p>
                <p className="mt-4 text-xs text-zinc-400">
                  {action.creatorId} · {action.category} · v{action.version} ·{" "}
                  {action.stats.runs === 0 ? "실행 기록 없음" : `성공 ${action.stats.successRate}% (${action.stats.verified}/${action.stats.runs})`}
                </p>
                {network.byAction.get(action.id) ? (<div className="mt-3"><ListingPills listing={network.byAction.get(action.id)!} /></div>) : null}
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
