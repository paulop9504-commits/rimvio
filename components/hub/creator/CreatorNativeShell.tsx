"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  CREATOR_NATIVE_NAV,
  resolveCreatorNativeSection,
  type CreatorNativeSection,
} from "@/lib/hub-creator/native-sections";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

type UnifiedRow = {
  resourceId: string;
  title: string;
  resourceType: string;
  status: string;
  version: string;
  updatedAt: string;
};

type PoolRow = {
  pool: string;
  id: string;
  version: string;
  name: string;
  purpose: string;
  verificationStatus: string;
};

type RunRow = {
  id: string;
  kind: "action" | "composition";
  status: string;
  actionId: string | null;
  createdAt: string;
};

export function CreatorNativeShell({ segments }: { segments?: readonly string[] }) {
  const section = resolveCreatorNativeSection(segments);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-white/[0.08] bg-[#0c0e12] px-4 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
          {copy.hubCreator.ingressEyebrow} · local
        </p>
        <h1 className="mt-1 text-lg font-semibold text-zinc-50">{copy.hubCreator.ingressTitle}</h1>
        <p className="mt-1 max-w-2xl text-[13px] text-zinc-500">{copy.hubCreator.ingressLead}</p>
        <nav className="mt-3 flex flex-wrap gap-1.5">
          {CREATOR_NATIVE_NAV.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className={cn(
                "rounded-full px-3 py-1 text-[12px]",
                section === item.id
                  ? "bg-violet-500/25 text-violet-100"
                  : "bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200",
              )}
            >
              {item.labelKo}
            </Link>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {section === "home" ? <HomeSection /> : null}
        {section === "learn" ? <LearnSection /> : null}
        {section === "test" ? <TestSection /> : null}
        {section === "published" ? <PublishedSection /> : null}
        {section === "registry" ? <RegistrySection /> : null}
        {section === "runs" ? <RunsSection /> : null}
      </div>
    </div>
  );
}

function HomeSection() {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <p className="text-sm text-zinc-400">
        외부 <code className="text-zinc-500">hub.rimvio.com</code> iframe은 쓰지 않습니다. 로컬 Hub 자원·Studio·Evidence만
        연결합니다.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        <CardLink href="/hub/resources/new" title="Create Resource" body="유형별 자원 생성 → Studio 또는 전용 폼" />
        <CardLink href="/hub/resources" title="My Resources" body="초안 · 검증 · 게시된 자원" />
        <CardLink href="/platform/studio" title="Studio" body="Action · Data · Formula · Composer" />
        <CardLink href="/hub/create" title="Dev Agent" body="Capability Runtime 로컬 워크벤치" />
      </ul>
      <ul className="space-y-2 pt-2">
        {CREATOR_NATIVE_NAV.filter((row) => row.id !== "home").map((row) => (
          <li key={row.id}>
            <Link href={row.href} className="block rounded-xl border border-white/10 bg-[#12141b] px-4 py-3 hover:border-violet-400/30">
              <p className="text-sm font-medium text-zinc-100">{row.labelKo}</p>
              <p className="mt-0.5 text-[12px] text-zinc-500">{row.description}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LearnSection() {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Callout>
        외부 사이트 「도메인 학습」임베드는 제거했습니다. 로컬 Ontology · Harness · Data로 학습합니다.
      </Callout>
      <ul className="grid gap-3 sm:grid-cols-2">
        <CardLink href="/hub/harness/builder" title="Harness Builder" body="도구·파이프라인 빌드" />
        <CardLink href="/hub/harness/labeller" title="Harness Labeller" body="라벨·검증" />
        <CardLink href="/hub/data" title="Reality Data" body="데이터 공급 · 검증" />
        <CardLink href="/platform/studio" title="Studio Ontology" body="프로젝트에서 Ontology 탭" />
      </ul>
    </div>
  );
}

function TestSection() {
  const [rows, setRows] = useState<UnifiedRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/platform/unified-resources");
      const json = (await res.json()) as { ok: boolean; resources?: UnifiedRow[]; message?: string };
      if (!json.ok) throw new Error(json.message ?? "load failed");
      setRows((json.resources ?? []).filter((row) => row.status !== "published" && row.status !== "archived"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "load failed");
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function validate(id: string) {
    setBusyId(id);
    setNote(null);
    setError(null);
    try {
      const res = await fetch(`/api/platform/unified-resources/${id}/validate`, { method: "POST" });
      const json = (await res.json()) as { ok: boolean; message?: string; resource?: { status: string } };
      if (!json.ok) throw new Error(json.message ?? "validate failed");
      setNote(`${id} → ${json.resource?.status ?? "validated"}`);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "validate failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Callout>게시 전 Validate만 실행합니다. 통과하지 않으면 Publish하지 마세요.</Callout>
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
      {note ? <p className="text-sm text-emerald-300/90">{note}</p> : null}
      {rows.length === 0 ? <p className="text-sm text-zinc-600">검증할 초안/설정 자원이 없습니다.</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.resourceId} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#12141b] px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm text-zinc-100">{row.title}</p>
              <p className="font-mono text-[10px] text-zinc-500">
                {row.resourceType} · {row.status} · {row.resourceId}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Link href={`/hub/resources/${row.resourceId}`} className="text-[11px] text-zinc-400 hover:text-zinc-200">
                열기
              </Link>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void validate(row.resourceId)}
                className="rounded-lg bg-violet-500/80 px-2.5 py-1 text-[11px] text-white disabled:opacity-40"
              >
                {busyId === row.resourceId ? "…" : "Validate"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PublishedSection() {
  const [rows, setRows] = useState<UnifiedRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/platform/unified-resources?status=published");
        const json = (await res.json()) as { ok: boolean; resources?: UnifiedRow[]; message?: string };
        if (!json.ok) throw new Error(json.message ?? "load failed");
        setRows(json.resources ?? []);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "load failed");
      }
    })();
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
      {rows.length === 0 && !error ? <p className="text-sm text-zinc-600">게시된 자원이 없습니다.</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.resourceId}>
            <Link
              href={`/hub/resources/${row.resourceId}`}
              className="block rounded-xl border border-white/10 bg-[#12141b] px-3 py-2 hover:border-violet-400/30"
            >
              <p className="text-sm text-zinc-100">{row.title}</p>
              <p className="font-mono text-[10px] text-zinc-500">
                {row.resourceType} · v{row.version} · {row.updatedAt}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/hub/resources" className="inline-block text-[12px] text-violet-300 hover:text-violet-200">
        My Resources →
      </Link>
    </div>
  );
}

function RegistrySection() {
  const [rows, setRows] = useState<PoolRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/platform/resource-pools?seed=1");
        const json = (await res.json()) as { ok: boolean; resources?: PoolRow[]; message?: string };
        if (!json.ok) throw new Error(json.message ?? "load failed");
        setRows(json.resources ?? []);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "load failed");
      }
    })();
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Callout>Resource Pools 카탈로그 (파일 레지스트리). Postgres dual-write는 서비스 롤이 있을 때만.</Callout>
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={`${row.pool}:${row.id}@${row.version}`} className="rounded-xl border border-white/10 bg-[#12141b] px-3 py-2">
            <p className="text-sm text-zinc-100">{row.name}</p>
            <p className="font-mono text-[10px] text-zinc-500">
              {row.pool}:{row.id}@{row.version} · {row.verificationStatus}
            </p>
            <p className="mt-1 text-[11px] text-zinc-600">{row.purpose}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RunsSection() {
  const [rows, setRows] = useState<RunRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/platform/hub-creator/runs");
        const json = (await res.json()) as { ok: boolean; runs?: RunRow[]; message?: string };
        if (!json.ok) throw new Error(json.message ?? "load failed");
        setRows(json.runs ?? []);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "load failed");
      }
    })();
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Callout>로컬 Evidence만 표시합니다. 외부 Hub runs iframe 없음.</Callout>
      {error ? <p className="text-sm text-red-300">{error}</p> : null}
      {rows.length === 0 && !error ? <p className="text-sm text-zinc-600">실행 기록이 없습니다.</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl border border-white/10 bg-[#12141b] px-3 py-2">
            <p className="font-mono text-[11px] text-zinc-200">{row.id}</p>
            <p className="text-[11px] text-zinc-500">
              {row.kind} · {row.status}
              {row.actionId ? ` · ${row.actionId}` : ""}
            </p>
            <p className="text-[10px] text-zinc-600">{row.createdAt}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CardLink({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <li>
      <Link href={href} className="block h-full rounded-xl border border-white/10 bg-[#12141b] p-4 hover:border-violet-400/30">
        <p className="text-sm font-medium text-zinc-100">{title}</p>
        <p className="mt-1 text-[12px] text-zinc-500">{body}</p>
      </Link>
    </li>
  );
}

function Callout({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[12px] text-amber-100/85">
      {children}
    </div>
  );
}
