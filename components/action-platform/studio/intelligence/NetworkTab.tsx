"use client";

import { useState } from "react";
import type { useStudioNetwork } from "@/components/action-platform/studio/hooks/useStudioNetwork";
import type { ProviderStatus } from "@/components/action-platform/network/network-client";
import {
  Chip,
  Empty,
  FIELD_CLASS,
  GhostButton,
  PrimaryButton,
  Section,
  Shimmer,
  type Tone,
} from "@/components/action-platform/studio/intelligence/ui";
import { formatMinor } from "@/lib/action-platform/action-network/money";

type Network = ReturnType<typeof useStudioNetwork>;
type SubTab = "publish" | "earnings" | "payouts";

const SUB_TABS: Array<[SubTab, string]> = [
  ["publish", "게시"],
  ["earnings", "수익"],
  ["payouts", "지급 · 분쟁"],
];

const STATE_LABEL: Record<string, string> = {
  DRAFT: "초안",
  VALIDATING: "점검 중",
  UNDER_REVIEW: "검증 대기",
  VERIFIED: "검증 통과",
  APPROVED: "승인됨",
  PUBLISHED: "게시됨",
  REJECTED: "반려",
  RESTRICTED: "제한",
  SUSPENDED: "중지",
  DEPRECATED: "지원 종료",
};

function stateTone(state: string): Tone {
  if (state === "PUBLISHED" || state === "APPROVED" || state === "VERIFIED") return "ok";
  if (state === "REJECTED" || state === "SUSPENDED" || state === "RESTRICTED") return "bad";
  return "info";
}

export function ProviderBanner({ provider }: { provider: ProviderStatus }) {
  return (
    <div className={`rounded-xl px-2.5 py-2 text-[11px] ${provider.mode === "live" ? "bg-emerald-500/10 text-emerald-200" : "bg-sky-500/10 text-sky-200"}`}>
      <span className="font-medium">{provider.label}</span>
      {provider.mode !== "live" ? <span className="text-sky-200/70"> · 이 화면의 금액은 실제 입금/출금이 아닙니다.</span> : null}
    </div>
  );
}

export function NetworkTab({ net }: { net: Network }) {
  const [sub, setSub] = useState<SubTab>("publish");
  if (net.loading) return <Shimmer rows={4} />;
  if (!net.me) return <Empty>{net.error ?? "Action Network에 연결할 수 없습니다."}</Empty>;
  return (
    <div className="space-y-2">
      <ProviderBanner provider={net.me.provider} />
      {!net.me.creator ? (
        <RegisterForm net={net} />
      ) : (
        <>
          <div className="flex gap-1">
            {SUB_TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSub(id)}
                className={`rounded-full px-2.5 py-1 text-[10px] ${sub === id ? "bg-white/20 text-white" : "bg-white/5 text-zinc-400"}`}
              >
                {label}
              </button>
            ))}
            <span className="ml-auto text-[10px] text-zinc-500">{net.me.creator.displayName}</span>
          </div>
          {sub === "publish" ? <PublishView net={net} /> : null}
          {sub === "earnings" ? <EarningsView net={net} /> : null}
          {sub === "payouts" ? <PayoutsView net={net} /> : null}
        </>
      )}
    </div>
  );
}

function RegisterForm({ net }: { net: Network }) {
  const [kind, setKind] = useState("INDIVIDUAL");
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  return (
    <Section title="제작자로 등록">
      <p>Action을 Hub에 게시하려면 제작자 약관에 동의해야 합니다.</p>
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-black/30 p-2 text-[10px] text-zinc-400">{net.me?.creatorTerms.text}</pre>
      <select value={kind} onChange={(event) => setKind(event.target.value)} className={FIELD_CLASS}>
        <option value="INDIVIDUAL">개인</option>
        <option value="DEVELOPER">개발자</option>
        <option value="EXPERT">전문가</option>
        <option value="ORGANIZATION">조직</option>
      </select>
      <input value={name} onChange={(event) => setName(event.target.value)} placeholder="표시 이름" className={FIELD_CLASS} />
      <label className="flex items-center gap-2 text-zinc-300">
        <input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> 약관에 동의합니다
      </label>
      <PrimaryButton disabled={!agree || name.trim().length < 2 || net.busy !== null} onClick={() => void net.register({ kind, displayName: name })}>
        등록
      </PrimaryButton>
      {net.error ? <p className="text-red-300">{net.error}</p> : null}
    </Section>
  );
}

export function PublishView({ net }: { net: Network }) {
  const [paid, setPaid] = useState(false);
  const [terms, setTerms] = useState("실행당 이용 라이선스입니다. 결과물은 상업적으로 사용할 수 있으며, Action 자체의 재판매는 허용되지 않습니다.");
  const [price, setPrice] = useState("1000");
  const [min, setMin] = useState("800");
  const [max, setMax] = useState("1500");
  const isReviewer = net.me?.roles.includes("reviewer") ?? false;

  return (
    <div className="space-y-2">
      <Section title="이 프로젝트를 Hub에 제출">
        <p>action.json을 제출하면 서버가 점검을 실행하고, 실제 실행으로 검증한 뒤 심사를 거쳐야 게시됩니다.</p>
        <label className="flex items-center gap-2 text-zinc-300">
          <input type="checkbox" checked={paid} onChange={(event) => setPaid(event.target.checked)} /> 유료 (실행당 과금)
        </label>
        <textarea value={terms} onChange={(event) => setTerms(event.target.value)} rows={3} className={`${FIELD_CLASS} resize-none`} />
        {paid ? (
          <div className="grid grid-cols-3 gap-1.5">
            <label className="text-[10px] text-zinc-500">
              기준가 (KRW)
              <input value={price} onChange={(event) => setPrice(event.target.value)} inputMode="numeric" className={FIELD_CLASS} />
            </label>
            <label className="text-[10px] text-zinc-500">
              최소
              <input value={min} onChange={(event) => setMin(event.target.value)} inputMode="numeric" className={FIELD_CLASS} />
            </label>
            <label className="text-[10px] text-zinc-500">
              최대
              <input value={max} onChange={(event) => setMax(event.target.value)} inputMode="numeric" className={FIELD_CLASS} />
            </label>
          </div>
        ) : null}
        <PrimaryButton
          disabled={net.busy !== null || terms.trim().length < 10}
          onClick={() =>
            void net.submit({
              license: { kind: paid ? "PAID_PER_EXECUTION" : "FREE", termsText: terms, commercialUse: paid },
              price: paid ? { amountMinor: Number(price), minMinor: Number(min), maxMinor: Number(max), currency: "KRW" } : null,
            })
          }
        >
          제출 및 점검
        </PrimaryButton>
        {net.error ? <p className="text-red-300">{net.error}</p> : null}
        {paid && net.me?.provider.mode !== "live" ? (
          <p className="text-[10px] text-sky-200/80">결제 제공자가 연결되기 전까지 유료 Action은 시뮬레이션 청구로만 기록되며 실제 수익이 아닙니다.</p>
        ) : null}
      </Section>

      <Section title={`내 게시물 ${net.publications.length}`} muted={net.publications.length === 0}>
        {net.publications.length === 0 ? <p>아직 제출한 Action이 없습니다.</p> : null}
        {net.publications.map((pub) => (
          <div key={pub.id} className="space-y-1 rounded-lg bg-black/20 p-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-zinc-200">{pub.summary.name ?? pub.actionId}</span>
              <span className="text-[10px] text-zinc-600">v{pub.version}</span>
              <Chip tone={stateTone(pub.state)}>{STATE_LABEL[pub.state] ?? pub.state}</Chip>
              {pub.securityVerdict ? <Chip title="보안 정책 결과 (품질 점수와 별개)">보안 {pub.securityVerdict}</Chip> : null}
            </div>
            {pub.checklist.filter((item) => !item.passed).map((item) => (
              <p key={item.id} className={item.blocking ? "text-red-300" : "text-amber-200"}>
                {item.blocking ? "✗" : "!"} {item.label}: {item.detail}
              </p>
            ))}
            {pub.verification ? (
              <p className="text-[10px] text-zinc-500">
                검증 {pub.verification.verified ? "통과" : "실패"} · {pub.verification.dataMode === "fixture" ? "샘플(fixture) 데이터" : pub.verification.dataMode ?? ""} · {pub.verification.detail}
              </p>
            ) : null}
            {pub.review ? <p className="text-[10px] text-zinc-500">심사: {pub.review.decision} — {pub.review.note}</p> : null}
            <div className="flex flex-wrap gap-1.5">
              {pub.state === "DRAFT" ? <GhostButton disabled={net.busy !== null} onClick={() => void net.step(pub.id, "validate")}>점검</GhostButton> : null}
              {pub.state === "UNDER_REVIEW" ? <PrimaryButton disabled={net.busy !== null} onClick={() => void net.step(pub.id, "verify")}>실제 실행으로 검증</PrimaryButton> : null}
              {pub.state === "VERIFIED" && isReviewer ? (
                <>
                  <PrimaryButton disabled={net.busy !== null} onClick={() => void net.review(pub.id, "approve", "승인")}>심사 승인</PrimaryButton>
                  <GhostButton disabled={net.busy !== null} onClick={() => void net.review(pub.id, "reject", "반려")}>반려</GhostButton>
                </>
              ) : null}
              {pub.state === "VERIFIED" && !isReviewer ? <span className="text-[10px] text-zinc-500">심사자 승인 대기</span> : null}
              {pub.state === "APPROVED" ? <PrimaryButton disabled={net.busy !== null} onClick={() => void net.step(pub.id, "publish")}>Hub에 게시</PrimaryButton> : null}
            </div>
          </div>
        ))}
      </Section>
    </div>
  );
}

export function EarningsView({ net }: { net: Network }) {
  const board = net.dashboard;
  if (!board) return <Empty>수익 데이터가 없습니다.</Empty>;
  const d = board.dashboard;
  return (
    <div className="space-y-2">
      <Section title="실행 현황">
        <p>
          실행 {d.totals.runs} · 청구 대상 {d.totals.billableRuns} · 사용자 {d.totals.uniqueUsers}명 · 성공률 {d.totals.successRate === null ? "—" : `${Math.round(d.totals.successRate * 100)}%`} · 검증률 {d.totals.verifyRate === null ? "—" : `${Math.round(d.totals.verifyRate * 100)}%`}
        </p>
        {d.notes.map((note) => (
          <p key={note} className="text-[10px] text-zinc-600">{note}</p>
        ))}
      </Section>
      <Section title="수익" muted={d.revenue.length === 0}>
        {d.revenue.length === 0 ? <p>아직 청구된 실행이 없습니다.</p> : null}
        {d.revenue.map((bucket) => (
          <div key={`${bucket.currency}-${bucket.mode}`} className="space-y-0.5 rounded-lg bg-black/20 p-1.5">
            <div className="flex items-center gap-1">
              <Chip tone={bucket.confidence === "confirmed" ? "ok" : "mock"} title={bucket.confidence === "estimated" ? "시뮬레이션 금액 — 실제 수익이 아닙니다" : "결제 제공자가 확인한 금액"}>
                {bucket.confidence === "confirmed" ? "확정" : "추정 · 시뮬레이션"}
              </Chip>
              <span className="text-zinc-300">{bucket.currency}</span>
            </div>
            <p>총 {formatMinor(bucket.grossMinor, bucket.currency)} · 환불 {formatMinor(bucket.refundsMinor, bucket.currency)} · 수수료 {formatMinor(bucket.feesMinor, bucket.currency)} · 순 {formatMinor(bucket.netMinor, bucket.currency)}</p>
            <p>정산됨(제작자 몫) {formatMinor(bucket.settledCreatorMinor, bucket.currency)} · 지급 예정 {formatMinor(bucket.payableMinor, bucket.currency)} · 미정산 {formatMinor(bucket.unsettledNetMinor, bucket.currency)}</p>
          </div>
        ))}
      </Section>
      <Section title="Action별" muted={d.actions.length === 0}>
        {d.actions.map((action) => (
          <div key={action.actionId} className="rounded-lg bg-black/20 p-1.5">
            <p className="text-zinc-200">{action.actionId}</p>
            <p>
              실행 {action.runs} · 사용자 {action.uniqueUsers}명 · 성공률 {action.successRate === null ? "—" : `${Math.round(action.successRate * 100)}%`}
              {action.trust ? ` · 품질 ${action.trust.score.toFixed(0)} (안전 인증 아님)` : ""}
            </p>
            {action.versions.map((version) => (
              <p key={version.version} className="text-[10px] text-zinc-600">v{version.version} · 실행 {version.runs}</p>
            ))}
          </div>
        ))}
      </Section>
      <Section title="정산 내역" muted={board.settlements.length === 0}>
        {board.settlements.length === 0 ? <p>정산은 기간(월)이 끝난 뒤 운영자가 실행합니다.</p> : null}
        {board.settlements.slice(-10).reverse().map((settlement) => (
          <p key={settlement.id}>
            {settlement.period} · {settlement.actionId} · 제작자 몫 {formatMinor(settlement.creatorMinor, settlement.currency)}
            <Chip tone={settlement.mode === "live" ? "ok" : "mock"}>{settlement.mode === "live" ? "확정" : "시뮬레이션"}</Chip>
            {settlement.state === "ON_HOLD" ? <Chip tone="warn">보류</Chip> : null}
          </p>
        ))}
      </Section>
    </div>
  );
}

export function PayoutsView({ net }: { net: Network }) {
  const payouts = net.payouts;
  const [type, setType] = useState("IP_CLAIM");
  const [actionId, setActionId] = useState("");
  const [description, setDescription] = useState("");
  const eligibility = payouts?.eligibility ?? null;
  const mode = net.payouts?.provider.mode === "live" ? "live" : "simulated";
  return (
    <div className="space-y-2">
      <Section title="지급">
        {eligibility ? (
          <>
            <p>
              <Chip tone={eligibility.status === "PENDING" ? "ok" : eligibility.status === "ON_HOLD" ? "warn" : "neutral"}>
                {eligibility.status === "PENDING" ? "요청 가능" : eligibility.status === "ON_HOLD" ? "보류 사유 있음" : "요청 불가"}
              </Chip>{" "}
              지급 가능 {formatMinor(eligibility.availableMinor, eligibility.currency)} · 최소 {eligibility.thresholdMinor === null ? "—" : formatMinor(eligibility.thresholdMinor, eligibility.currency)}
            </p>
            {eligibility.reasons.length ? <p className="text-[10px] text-zinc-500">{eligibility.reasons.join(" · ")}</p> : null}
            <p className="text-[10px] text-sky-200/80">{eligibility.note}</p>
          </>
        ) : null}
        <PrimaryButton disabled={net.busy !== null || !eligibility || eligibility.status === "NOT_ELIGIBLE"} onClick={() => void net.requestPayout({ currency: eligibility?.currency ?? "KRW", mode })}>
          지급 요청 ({mode === "live" ? "확정 잔액" : "시뮬레이션 명세서"})
        </PrimaryButton>
        {net.error ? <p className="text-red-300">{net.error}</p> : null}
        {(payouts?.payouts ?? []).map((payout) => (
          <div key={payout.id} className="rounded-lg bg-black/20 p-1.5">
            <p className="flex flex-wrap items-center gap-1">
              <Chip tone={payout.status === "PAID" ? "ok" : payout.status === "FAILED" ? "bad" : payout.status === "ON_HOLD" ? "warn" : "info"}>{payout.status}</Chip>
              {formatMinor(payout.amountMinor, payout.currency)}
              <Chip tone={payout.mode === "live" ? "ok" : "mock"}>{payout.mode === "live" ? "확정 잔액" : "시뮬레이션"}</Chip>
            </p>
            {payout.status === "APPROVED" && payout.mode !== "live" ? <p className="text-[10px] text-sky-200/80">승인까지만 진행됩니다. 결제 제공자가 없어 실제 송금은 일어나지 않습니다.</p> : null}
            {payout.holdReason ? <p className="text-[10px] text-amber-200">보류: {payout.holdReason}</p> : null}
            {payout.failureReason ? <p className="text-[10px] text-red-300">실패: {payout.failureReason}</p> : null}
          </div>
        ))}
      </Section>

      <Section title={`분쟁 ${net.disputes.length}`} muted={net.disputes.length === 0}>
        {net.disputes.length === 0 ? <p>접수된 분쟁이 없습니다.</p> : null}
        {net.disputes.map((dispute) => (
          <div key={dispute.id} className="rounded-lg bg-black/20 p-1.5">
            <p className="flex flex-wrap items-center gap-1">
              <Chip tone={dispute.status.startsWith("RESOLVED") ? "ok" : dispute.status === "REJECTED" ? "neutral" : "warn"}>{dispute.status}</Chip>
              <span className="text-zinc-200">{dispute.type}</span>
              <span className="text-[10px] text-zinc-600">{dispute.actionId}</span>
            </p>
            <p className="text-[10px] text-zinc-500">{dispute.description}</p>
            {dispute.resolution ? <p className="text-[10px] text-zinc-400">처리: {dispute.resolution.note}{dispute.resolution.refundMinor ? ` · 환불 ${dispute.resolution.refundMinor}` : ""}</p> : null}
          </div>
        ))}
        <div className="space-y-1.5 rounded-lg border border-white/10 p-2">
          <p className="text-zinc-300">권리 침해 · 보안 · 라이선스 위반 신고</p>
          <select value={type} onChange={(event) => setType(event.target.value)} className={FIELD_CLASS}>
            <option value="IP_CLAIM">저작권/IP 침해</option>
            <option value="LICENSE_VIOLATION">라이선스 위반</option>
            <option value="SECURITY">보안 문제</option>
          </select>
          <input value={actionId} onChange={(event) => setActionId(event.target.value)} placeholder="Action ID" className={FIELD_CLASS} />
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} placeholder="무엇이 문제인지 적어 주세요 (10자 이상)" className={`${FIELD_CLASS} resize-none`} />
          <PrimaryButton disabled={net.busy !== null || !actionId.trim() || description.trim().length < 10} onClick={() => void net.fileDispute({ type, actionId: actionId.trim(), description })}>
            신고 접수
          </PrimaryButton>
        </div>
      </Section>
    </div>
  );
}
