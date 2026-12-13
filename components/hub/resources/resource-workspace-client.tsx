"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { UNIFIED_LIFECYCLE, consumeModeForType } from "@/lib/unified-resource/types";
import type { UnifiedPayload, UnifiedResourceRecord } from "@/lib/unified-resource/types";

export function ResourceWorkspaceClient({ id }: { id: string }) {
  const [row, setRow] = useState<UnifiedResourceRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const res = await fetch(`/api/platform/unified-resources/${id}`);
    const json = (await res.json()) as { ok: boolean; resource?: UnifiedResourceRecord; message?: string };
    if (!json.ok || !json.resource) {
      setError(json.message ?? "not found");
      return;
    }
    setRow(json.resource);
  }, [id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function save(patch: Partial<UnifiedResourceRecord>) {
    if (!row) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/platform/unified-resources/${id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { ok: boolean; resource?: UnifiedResourceRecord; message?: string };
      if (!json.ok || !json.resource) throw new Error(json.message ?? "save failed");
      setRow(json.resource);
      setMessage("Draft 저장됨 (게시 아님)");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "save failed");
    } finally {
      setBusy(false);
    }
  }

  async function post(path: "validate" | "preview" | "publish") {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/platform/unified-resources/${id}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: path === "publish" ? JSON.stringify({ approved: true, actorId: "guest" }) : undefined,
      });
      const json = (await res.json()) as { ok: boolean; resource?: UnifiedResourceRecord; message?: string };
      if (!json.ok) throw new Error(json.message ?? path);
      if (json.resource) setRow(json.resource);
      setMessage(path === "publish" ? "Hub catalog에 게시됨" : path);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : path);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("초안을 삭제할까요? 게시된 자원은 삭제되지 않습니다.")) return;
    const res = await fetch(`/api/platform/unified-resources/${id}`, { method: "DELETE" });
    const json = (await res.json()) as { ok: boolean; message?: string };
    if (!json.ok) {
      setError(json.message ?? "delete blocked");
      return;
    }
    window.location.href = "/hub/resources";
  }

  if (!row && !error) return <div className="mx-auto max-w-3xl px-4 py-12 h-40 animate-pulse rounded-2xl bg-white/[0.04]" />;
  if (!row) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <p className="text-red-300">{error}</p>
        <Link href="/hub/resources" className="mt-4 inline-block text-sm text-zinc-400">
          My Resources
        </Link>
      </div>
    );
  }

  const consume = consumeModeForType(row.resourceType);
  const studioHref =
    row.payload.kind === "studio" && row.payload.studio.studioProjectId
      ? `/platform/studio/${row.payload.studio.studioProjectId}`
      : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/hub/resources" className="text-[12px] text-zinc-500 hover:text-zinc-300">
          ← My Resources
        </Link>
        <p className="text-[11px] text-zinc-600">
          Agent consume: {consume} · 저장은 Draft
        </p>
      </div>
      <h1 className="mt-3 text-2xl font-semibold text-zinc-50">{row.title}</h1>
      <p className="mt-1 text-sm text-zinc-500">
        {row.resourceType} · v{row.version} · {row.visibility}
      </p>

      <ol className="mt-6 flex flex-wrap gap-1">
        {UNIFIED_LIFECYCLE.filter((s) => s !== "archived").map((step) => (
          <li
            key={step}
            className={`rounded-full px-2.5 py-1 text-[10px] ${
              row.status === step ? "bg-violet-500 text-white" : "bg-white/10 text-zinc-500"
            }`}
          >
            {step}
          </li>
        ))}
      </ol>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void save({ title: row.title, description: row.description, payload: row.payload, visibility: row.visibility })}
          className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-zinc-200"
        >
          저장
        </button>
        <button type="button" disabled={busy} onClick={() => void post("validate")} className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px]">
          검증
        </button>
        <button type="button" disabled={busy} onClick={() => void post("preview")} className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px]">
          Preview
        </button>
        <button
          type="button"
          disabled={busy || row.resourceType === "agent" || row.payload.kind === "studio"}
          onClick={() => {
            if (window.confirm("Hub에 게시할까요? Canonical/결제와는 별개입니다.")) void post("publish");
          }}
          className="rounded-lg bg-violet-500 px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
        >
          Publish
        </button>
        <button type="button" onClick={() => void remove()} className="rounded-lg border border-red-500/30 px-3 py-1.5 text-[12px] text-red-300">
          삭제
        </button>
      </div>
      {message ? <p className="mt-2 text-[12px] text-emerald-400">{message}</p> : null}
      {error ? <p className="mt-2 text-[12px] text-red-300">{error}</p> : null}
      {row.validation ? (
        <ul className="mt-3 space-y-1 text-[12px]">
          {row.validation.checks.map((check) => (
            <li key={check.rule} className={check.passed ? "text-zinc-500" : "text-amber-300"}>
              {check.passed ? "pass" : "fail"} · {check.rule} · {check.detail}
            </li>
          ))}
        </ul>
      ) : null}

      {studioHref ? (
        <p className="mt-6 rounded-xl border border-white/10 p-4 text-sm text-zinc-300">
          Action/Data는 Studio에서 검증·게시합니다.{" "}
          <Link href={studioHref} className="text-violet-300 underline">
            Studio 열기
          </Link>
        </p>
      ) : null}

      {row.payload.kind === "agent" ? (
        <p className="mt-6 rounded-xl border border-amber-500/30 p-4 text-sm text-amber-200">
          Agent/Application 런타임은 아직 배포되지 않아 Publish가 차단됩니다. 지침만 Draft로 저장됩니다.
        </p>
      ) : null}

      <div className="mt-6 space-y-3">
        <Field label="Title">
          <input
            value={row.title}
            onChange={(e) => setRow({ ...row, title: e.target.value })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Description">
          <textarea
            value={row.description}
            onChange={(e) => setRow({ ...row, description: e.target.value })}
            className="min-h-[72px] w-full rounded-xl border border-white/10 bg-[#12141b] px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Visibility">
          <select
            value={row.visibility}
            onChange={(e) => setRow({ ...row, visibility: e.target.value as UnifiedResourceRecord["visibility"] })}
            className="h-10 rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          >
            <option value="private">private</option>
            <option value="unlisted">unlisted</option>
            <option value="public">public</option>
          </select>
        </Field>
        <TypeFields
          payload={row.payload}
          onChange={(payload) => setRow({ ...row, payload })}
        />
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: import("react").ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-zinc-500">{label}</span>
      {children}
    </label>
  );
}

function TypeFields({
  payload,
  onChange,
}: {
  payload: UnifiedPayload;
  onChange: (next: UnifiedPayload) => void;
}) {
  if (payload.kind === "product") {
    const p = payload.product;
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 p-4">
        <p className="text-[12px] font-medium text-zinc-300">Product</p>
        <Field label="Price (KRW)">
          <input
            type="number"
            value={p.priceKrw ?? ""}
            onChange={(e) =>
              onChange({
                kind: "product",
                product: { ...p, priceKrw: e.target.value === "" ? null : Number(e.target.value) },
              })
            }
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Category">
          <input
            value={p.category}
            onChange={(e) => onChange({ kind: "product", product: { ...p, category: e.target.value } })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Condition">
          <input
            value={p.condition}
            onChange={(e) => onChange({ kind: "product", product: { ...p, condition: e.target.value } })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Image URL">
          <input
            value={p.imageUrls[0] ?? ""}
            onChange={(e) => onChange({ kind: "product", product: { ...p, imageUrls: [e.target.value] } })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Trade">
          <select
            value={p.tradeMode}
            onChange={(e) =>
              onChange({
                kind: "product",
                product: { ...p, tradeMode: e.target.value as typeof p.tradeMode },
              })
            }
            className="h-10 rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          >
            <option value="shipping">shipping</option>
            <option value="meetup">meetup</option>
            <option value="either">either</option>
          </select>
        </Field>
        <p className="text-[11px] text-zinc-600">주문·결제는 이 메타데이터와 분리되어 있으며 이 화면에서 실행하지 않습니다.</p>
      </div>
    );
  }
  if (payload.kind === "service") {
    const s = payload.service;
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 p-4">
        <p className="text-[12px] font-medium text-zinc-300">Service</p>
        <Field label="Scope">
          <textarea
            value={s.scope}
            onChange={(e) => onChange({ kind: "service", service: { ...s, scope: e.target.value } })}
            className="min-h-[72px] w-full rounded-xl border border-white/10 bg-[#12141b] px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Price note">
          <input
            value={s.priceNote}
            onChange={(e) => onChange({ kind: "service", service: { ...s, priceNote: e.target.value } })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <label className="flex items-center gap-2 text-[12px] text-zinc-400">
          <input
            type="checkbox"
            checked={s.inquiryEnabled}
            onChange={(e) => onChange({ kind: "service", service: { ...s, inquiryEnabled: e.target.checked } })}
          />
          문의 허용
        </label>
        <label className="flex items-center gap-2 text-[12px] text-zinc-400">
          <input
            type="checkbox"
            checked={s.orderEnabled}
            onChange={(e) => onChange({ kind: "service", service: { ...s, orderEnabled: e.target.checked } })}
          />
          주문 연결 (결제 미구현 — 플래그만)
        </label>
      </div>
    );
  }
  if (payload.kind === "knowledge") {
    const k = payload.knowledge;
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 p-4">
        <p className="text-[12px] font-medium text-zinc-300">Knowledge</p>
        <Field label="Source">
          <input
            value={k.source}
            onChange={(e) => onChange({ kind: "knowledge", knowledge: { ...k, source: e.target.value } })}
            className="h-10 w-full rounded-xl border border-white/10 bg-[#12141b] px-3 text-sm"
          />
        </Field>
        <Field label="Body">
          <textarea
            value={k.body}
            onChange={(e) => onChange({ kind: "knowledge", knowledge: { ...k, body: e.target.value } })}
            className="min-h-[160px] w-full rounded-xl border border-white/10 bg-[#12141b] px-3 py-2 text-sm"
          />
        </Field>
      </div>
    );
  }
  if (payload.kind === "agent") {
    const a = payload.agent;
    return (
      <div className="space-y-3 rounded-2xl border border-white/10 p-4">
        <Field label="Instructions">
          <textarea
            value={a.instructions}
            onChange={(e) => onChange({ kind: "agent", agent: { ...a, instructions: e.target.value } })}
            className="min-h-[120px] w-full rounded-xl border border-white/10 bg-[#12141b] px-3 py-2 text-sm"
          />
        </Field>
      </div>
    );
  }
  return null;
}
