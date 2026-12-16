"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { NetworkSection } from "@/components/action-platform/network/hub-network";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type Detail = {
  action: {
    id: string;
    name: string;
    version: string;
    description: string;
    category: string;
    intent: string;
    inputSchema: { required?: string[]; properties: Record<string, { type: string }> };
    outputSchema: { required?: string[]; properties: Record<string, { type: string }> };
    steps: Array<{ id: string; type: string }>;
    verification: { rules: string[] };
    permissions: Array<{ label: string; risk: string }>;
    metadata: { creatorId: string; dataMode: string; fixtureReason?: string };
  };
  stats: { runs: number; verified: number; successRate: number | null };
  ratingNote: string;
};

export function HubDetail({ actionId }: { actionId: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/platform/hub/actions/${encodeURIComponent(actionId)}`)
      .then(async (response) => {
        const body = (await response.json()) as Detail & { message?: string };
        if (!response.ok) throw new Error(body.message ?? "불러오지 못했습니다.");
        if (!cancelled) setDetail(body);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "불러오지 못했습니다.");
      });
    return () => {
      cancelled = true;
    };
  }, [actionId]);

  const action = detail?.action;

  return (
    <div className="min-h-dvh bg-[#f6f7f9] text-zinc-900">
      <PlatformNav active="hub" />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <Link href="/platform/hub" className="text-sm text-zinc-500">
          Hub
        </Link>
        {error ? <p className="mt-6 text-sm text-red-600">{error}</p> : null}
        {!action && !error ? <div className="mt-6 h-40 animate-pulse rounded-3xl bg-white" /> : null}
        {detail && action ? (
          <article className="mt-4 rounded-3xl bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{action.name}</h1>
              <span className="rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-800">
                {action.metadata.dataMode === "fixture" ? "샘플 데이터" : "live"}
              </span>
            </div>
            <p className="mt-3 text-sm leading-6 text-zinc-600">{action.description}</p>
            {action.metadata.fixtureReason ? (
              <p className="mt-3 text-sm text-amber-800">{action.metadata.fixtureReason}</p>
            ) : null}
            <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-zinc-400">제작자</dt>
                <dd>{action.metadata.creatorId}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">성공률</dt>
                <dd>
                  {detail.stats.runs === 0
                    ? "실행 기록 없음"
                    : `${detail.stats.successRate}% (${detail.stats.verified}/${detail.stats.runs})`}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-400">평점</dt>
                <dd>{detail.ratingNote}</dd>
              </div>
              <div>
                <dt className="text-zinc-400">검증</dt>
                <dd>{action.verification.rules.join(", ")}</dd>
              </div>
            </dl>
            <h2 className="mt-6 text-sm font-medium">단계</h2>
            <ul className="mt-2 space-y-1 text-sm text-zinc-600">
              {action.steps.map((step) => (
                <li key={step.id}>
                  {step.id} · {step.type}
                </li>
              ))}
            </ul>
          </article>
        ) : null}
        {detail && action ? <NetworkSection actionId={action.id} /> : null}
      </main>
    </div>
  );
}
