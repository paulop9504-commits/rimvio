"use client";

import { useCallback, useEffect, useState } from "react";
import { networkApi, type Listing } from "@/components/action-platform/network/network-client";
import { formatMinor } from "@/lib/action-platform/action-network/money";

/** Public Hub listings annotated for the signed-in user. Signed-out visitors simply get no network facts. */
export function useNetworkListings(): { byAction: Map<string, Listing>; signedIn: boolean } {
  const [state, setState] = useState<{ byAction: Map<string, Listing>; signedIn: boolean }>({ byAction: new Map(), signedIn: false });
  useEffect(() => {
    let cancelled = false;
    void networkApi<{ listings: Listing[] }>("listings")
      .then((body) => {
        if (!cancelled) setState({ byAction: new Map(body.listings.map((row) => [row.actionId, row])), signedIn: true });
      })
      .catch(() => {
        if (!cancelled) setState({ byAction: new Map(), signedIn: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

function Pill({ tone, children, title }: { tone: "free" | "paid" | "warn" | "neutral"; children: React.ReactNode; title?: string }) {
  const cls = { free: "bg-emerald-50 text-emerald-700", paid: "bg-violet-50 text-violet-700", warn: "bg-amber-50 text-amber-800", neutral: "bg-zinc-100 text-zinc-600" }[tone];
  return (
    <span title={title} className={`rounded-full px-2 py-1 text-[11px] ${cls}`}>
      {children}
    </span>
  );
}

export function ListingPills({ listing }: { listing: Listing }) {
  return (
    <span className="flex flex-wrap gap-1">
      {listing.price ? (
        <Pill tone={listing.price.free ? "free" : "paid"}>{listing.price.free ? "무료" : listing.price.display}</Pill>
      ) : null}
      {listing.license ? <Pill tone="neutral">{listing.license.kind}</Pill> : null}
      {listing.verification.verified ? <Pill tone="free" title="게시 전 실제 실행으로 검증되었습니다">검증됨</Pill> : null}
      {listing.trust ? <Pill tone="neutral" title={listing.trust.note}>품질 {listing.trust.score.toFixed(0)}</Pill> : null}
    </span>
  );
}

export function NetworkSection({ actionId }: { actionId: string }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dispute, setDispute] = useState<{ type: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await networkApi<{ listing: Listing }>(`listings/${encodeURIComponent(actionId)}`);
      setListing(body.listing);
      setError(null);
    } catch (reason) {
      setListing(null);
      setError(reason instanceof Error ? reason.message : "불러오지 못했습니다.");
    }
  }, [actionId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error && !listing) {
    return (
      <section className="mt-6 rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-500">
        <h2 className="font-medium text-zinc-700">네트워크 정보</h2>
        <p className="mt-1">{error === "no published Action with that id" ? "이 Action은 Hub 네트워크에 게시된 제작자 Action이 아닙니다." : error}</p>
      </section>
    );
  }
  if (!listing) return <div className="mt-6 h-24 animate-pulse rounded-2xl bg-zinc-100" />;

  const accept = async () => {
    if (!listing.license) return;
    setBusy(true);
    try {
      await networkApi(`licenses/${listing.license.id}/accept`, { method: "POST", body: {} });
      setNote("라이선스에 동의했습니다.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "실패했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const report = async () => {
    if (!dispute) return;
    setBusy(true);
    try {
      await networkApi("disputes", { method: "POST", body: { type: dispute.type, actionId, description: dispute.text } });
      setNote("신고가 접수되었습니다. 증거와 기록은 삭제되지 않고 검토됩니다.");
      setDispute(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "실패했습니다.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 space-y-4 rounded-2xl bg-zinc-50 p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">제작자 · 가격 · 라이선스</h2>
        <ListingPills listing={listing} />
      </div>

      {listing.creator ? (
        <p className="text-zinc-600">
          <span className="text-zinc-400">제작자 </span>
          {listing.creator.displayName} · {listing.creator.kind}
          {listing.creator.bio ? <span className="block text-xs text-zinc-500">{listing.creator.bio}</span> : null}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-zinc-400">가격</p>
          <p>{listing.price ? (listing.price.free ? "무료" : `${listing.price.display}`) : "—"}</p>
          {listing.price && !listing.price.free ? (
            <p className="text-xs text-zinc-500">
              실행 전 비용 범위 {formatMinor(listing.price.minMinor, listing.price.currency ?? "KRW")} ~ {formatMinor(listing.price.maxMinor, listing.price.currency ?? "KRW")} · 실행마다 승인이 필요합니다.
            </p>
          ) : null}
          {listing.priceHistory?.length ? (
            <p className="text-[11px] text-zinc-400">가격 버전 {listing.priceHistory.map((row) => `v${row.version}`).join(" → ")} · 이전 실행은 당시 가격을 유지합니다.</p>
          ) : null}
        </div>
        <div>
          <p className="text-zinc-400">신뢰</p>
          <p>{listing.trust ? `품질 지표 ${listing.trust.score.toFixed(0)} (표본 ${listing.trust.sampleSize})` : "품질 데이터 없음"}</p>
          <p className="text-xs text-zinc-500">
            보안 {listing.security.verdict ?? "미검사"} · 상태 {listing.security.governanceState ?? "—"} · 품질 지표는 안전 인증이 아닙니다.
          </p>
        </div>
        <div>
          <p className="text-zinc-400">버전</p>
          <p>{listing.versions.map((row) => `v${row.version}`).join(", ")}</p>
          <p className="text-xs text-zinc-500">게시된 버전은 수정되지 않고, 변경은 새 버전으로만 나옵니다.</p>
        </div>
        <div>
          <p className="text-zinc-400">검증</p>
          <p>{listing.verification.verified ? "게시 전 실제 실행으로 검증됨" : "검증 기록 없음"}</p>
        </div>
      </div>

      {listing.license ? (
        <div className="rounded-xl bg-white p-3">
          <p className="text-zinc-400">라이선스 · {listing.license.kind}</p>
          <p className="mt-1 text-xs text-zinc-500">
            상업적 이용 {listing.license.commercialUse ? "가능" : "불가"} · 재배포 {listing.license.redistribution ? "가능" : "불가"} · 수정 {listing.license.modification ? "가능" : "불가"}
          </p>
          {listing.license.termsText ? <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-zinc-600">{listing.license.termsText}</p> : null}
          {listing.license.accepted ? (
            <p className="mt-2 text-xs text-emerald-700">동의함</p>
          ) : (
            <button type="button" disabled={busy} onClick={() => void accept()} className="mt-2 rounded-full bg-zinc-900 px-4 py-2 text-xs text-white disabled:opacity-50">
              라이선스에 동의
            </button>
          )}
        </div>
      ) : null}

      <div className={`rounded-xl p-3 text-xs ${listing.access.allowed ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
        {listing.access.allowed
          ? "지금 이 계정으로 Agent가 사용할 수 있습니다."
          : `지금은 사용할 수 없습니다: ${listing.access.reason ?? listing.access.code}`}
      </div>
      <p className={`text-xs ${listing.provider.mode === "live" ? "text-emerald-700" : "text-sky-700"}`}>{listing.provider.label}</p>

      <div className="border-t border-black/5 pt-3">
        {dispute ? (
          <div className="space-y-2">
            <select value={dispute.type} onChange={(event) => setDispute({ ...dispute, type: event.target.value })} className="h-9 w-full rounded-xl border border-black/10 bg-white px-3 text-xs">
              <option value="IP_CLAIM">저작권/IP 침해</option>
              <option value="LICENSE_VIOLATION">라이선스 위반</option>
              <option value="SECURITY">보안 문제</option>
            </select>
            <textarea value={dispute.text} onChange={(event) => setDispute({ ...dispute, text: event.target.value })} rows={3} placeholder="무엇이 문제인지 적어 주세요 (10자 이상)" className="w-full rounded-xl border border-black/10 bg-white p-3 text-xs" />
            <div className="flex gap-2">
              <button type="button" disabled={busy || dispute.text.trim().length < 10} onClick={() => void report()} className="rounded-full bg-zinc-900 px-4 py-2 text-xs text-white disabled:opacity-50">
                신고 접수
              </button>
              <button type="button" onClick={() => setDispute(null)} className="rounded-full bg-zinc-200 px-4 py-2 text-xs">
                취소
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setDispute({ type: "SECURITY", text: "" })} className="text-xs text-zinc-400 underline">
            문제 신고
          </button>
        )}
        {note ? <p className="mt-2 text-xs text-emerald-700">{note}</p> : null}
        {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      </div>
    </section>
  );
}
