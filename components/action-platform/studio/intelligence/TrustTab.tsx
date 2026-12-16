"use client";

import { useState } from "react";
import type { GovernanceRow } from "@/components/action-platform/studio/hooks/useStudioIntelligence";
import {
  Chip,
  Empty,
  FIELD_CLASS,
  PrimaryButton,
  Section,
  Shimmer,
  type Tone,
  verdictTone,
} from "@/components/action-platform/studio/intelligence/ui";

const STATE_LABEL: Record<string, string> = {
  DRAFT: "초안",
  IN_REVIEW: "검토 중",
  APPROVED: "승인됨",
  RESTRICTED: "제한",
  SUSPENDED: "정지",
  DEPRECATED: "지원 종료",
  REJECTED: "거부됨",
};

function stateTone(state: string | null): Tone {
  if (state === "APPROVED") return "ok";
  if (state === "SUSPENDED" || state === "REJECTED") return "bad";
  if (state === "RESTRICTED" || state === "DEPRECATED" || state === "IN_REVIEW") return "warn";
  return "neutral";
}

const QUALITY_LABEL: Record<string, string> = {
  schemaCompleteness: "스키마 완성도",
  preconditions: "사전 조건",
  reliability: "신뢰성",
  verification: "검증",
  recovery: "복구",
  runtimeHarnessCompat: "런타임 호환",
  docs: "문서",
  reproducibility: "재현성",
};

export function TrustTab({
  rows,
  loading,
  busy,
  onTransition,
}: {
  rows: GovernanceRow[];
  loading: boolean;
  busy: string | null;
  onTransition: (input: { actionId: string; version: string; next: string; reason: string }) => void;
}) {
  if (loading && rows.length === 0) return <Shimmer />;
  if (rows.length === 0) return <Empty>실행 가능한 Action이 없습니다.</Empty>;
  const governed = rows.filter((row) => row.governed);
  const ungoverned = rows.length - governed.length;

  return (
    <div className="space-y-2">
      <p className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[10px] leading-4 text-zinc-500">
        품질 점수는 신뢰성·검증·스키마 등 <span className="text-zinc-300">품질 지표</span>의 가중 합이며 <span className="text-zinc-300">안전 인증이 아닙니다</span>.
        보안 판정은 점수와 별개로 표시되고, 차단 판정은 점수와 무관하게 배포를 막습니다.
      </p>
      {ungoverned > 0 ? <p className="text-[10px] text-zinc-600">거버넌스 기록이 없는 Action {ungoverned}개는 아래에서 “미등록”으로 표시됩니다.</p> : null}
      <ul className="space-y-1.5">
        {rows.map((row) => (
          <TrustRow key={`${row.actionId}@${row.version}`} row={row} busy={busy} onTransition={onTransition} />
        ))}
      </ul>
    </div>
  );
}

function TrustRow({
  row,
  busy,
  onTransition,
}: {
  row: GovernanceRow;
  busy: string | null;
  onTransition: (input: { actionId: string; version: string; next: string; reason: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState("");
  const [reason, setReason] = useState("");
  const target = next || row.allowedNext[0] || "";

  return (
    <li className="rounded-xl border border-white/10 bg-[#14141a]">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left">
        <span className="min-w-0">
          <span className="block truncate text-[11px] text-zinc-200">{row.name}</span>
          <span className="block truncate font-mono text-[10px] text-zinc-600">
            {row.actionId}@{row.version}
          </span>
        </span>
        <span className="flex shrink-0 flex-wrap justify-end gap-1">
          {row.governed ? <Chip tone={stateTone(row.state)}>{STATE_LABEL[row.state ?? ""] ?? row.state}</Chip> : <Chip tone="neutral">미등록</Chip>}
          {row.trustScore !== null ? <Chip title="품질 지표 — 안전 인증 아님">품질 {row.trustScore.toFixed(0)}</Chip> : null}
          {row.securityVerdict ? <Chip tone={verdictTone(row.securityVerdict)}>보안 {row.securityVerdict}</Chip> : null}
        </span>
      </button>

      {open ? (
        <div className="space-y-2 border-t border-white/5 p-2.5">
          {!row.governed ? (
            <p className="text-[11px] text-zinc-500">거버넌스 기록이 없습니다. 게시 파이프라인을 거친 Action만 상태 전환을 할 수 있습니다.</p>
          ) : (
            <>
              <Section title="배포 가능 여부" right={row.distribution ? <Chip tone={row.distribution.allow ? "ok" : "bad"}>{row.distribution.allow ? "허용" : "차단"}</Chip> : undefined}>
                <p>{row.distribution?.reason ?? "—"}</p>
                <p className="text-[10px] text-zinc-600">보안 발견 {row.securityFindings}건 · 사고 {row.incidents}건</p>
              </Section>

              <Section title="품질 지표">
                {row.quality ? (
                  <ul className="space-y-1">
                    {Object.entries(row.quality).map(([key, value]) => (
                      <li key={key} className="flex items-center gap-2">
                        <span className="w-24 shrink-0 text-[10px] text-zinc-500">{QUALITY_LABEL[key] ?? key}</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <span className="block h-full rounded-full bg-violet-400/70" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
                        </span>
                        <span className="w-7 text-right text-[10px] text-zinc-400">{Math.round(value)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>평가 전</p>
                )}
                {row.trustReasons.length ? (
                  <ul className="list-disc space-y-0.5 pl-3.5 text-[10px] text-zinc-500">
                    {row.trustReasons.slice(0, 5).map((reasonLine, index) => (
                      <li key={`${index}-${reasonLine.slice(0, 20)}`}>{reasonLine}</li>
                    ))}
                  </ul>
                ) : null}
              </Section>

              <Section title="실행 이력 (Mock / 실제 분리)">
                {row.analytics ? (
                  <p>
                    <Chip tone="mock">Mock {row.analytics.mockRuns}회</Chip> <Chip tone="ok">실제 {row.analytics.realRuns}회 · 성공 {row.analytics.realSuccesses}</Chip>
                    {row.analytics.sampleSize < 5 ? <span className="text-[10px] text-amber-200/80"> 표본이 적어 점수 신뢰도가 낮습니다</span> : null}
                  </p>
                ) : (
                  <p>기록 없음</p>
                )}
              </Section>

              <Section title="상태 전환 (사람 결정)">
                {row.allowedNext.length === 0 ? (
                  <p>이 상태에서 가능한 전환이 없습니다.</p>
                ) : (
                  <form
                    className="space-y-1.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!target || !reason.trim()) return;
                      onTransition({ actionId: row.actionId, version: row.version, next: target, reason });
                      setReason("");
                      setNext("");
                    }}
                  >
                    <select
                      value={target}
                      onChange={(event) => setNext(event.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#16161c] px-2 py-1.5 text-[11px] text-zinc-200"
                    >
                      {row.allowedNext.map((state) => (
                        <option key={state} value={state}>
                          {row.state} → {STATE_LABEL[state] ?? state}
                        </option>
                      ))}
                    </select>
                    <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="사유 (필수)" className={FIELD_CLASS} />
                    <PrimaryButton type="submit" disabled={!reason.trim() || busy !== null}>
                      전환
                    </PrimaryButton>
                  </form>
                )}
                {row.history.length ? (
                  <ul className="space-y-0.5 text-[10px] text-zinc-600">
                    {row.history.slice(-5).map((entry, index) => (
                      <li key={`${entry.at}-${index}`}>
                        {STATE_LABEL[entry.state] ?? entry.state} · {entry.actor} · {entry.reason}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Section>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}
