"use client";

import { useState } from "react";
import type { CompositionSummary } from "@/lib/action-platform/action-composition/summary";
import { formatMinor } from "@/lib/action-platform/action-network/money";
import {
  Chip,
  Empty,
  FIELD_CLASS,
  GhostButton,
  PrimaryButton,
  Section,
  Shimmer,
  type Tone,
  verdictTone,
} from "@/components/action-platform/studio/intelligence/ui";

const STATUS_LABEL: Record<string, string> = {
  queued: "대기",
  planning: "계획 중",
  awaiting_clarification: "질문 대기",
  awaiting_approval: "승인 대기",
  executing: "실행 중",
  recovering: "복구 중",
  verifying: "검증 중",
  completed: "완료",
  failed: "실패",
  cancelled: "중단",
};

function statusTone(status: string): Tone {
  if (status === "completed") return "ok";
  if (status === "failed") return "bad";
  if (status === "cancelled") return "neutral";
  if (status === "awaiting_approval" || status === "awaiting_clarification") return "warn";
  return "info";
}

function nodeDepths(plan: NonNullable<CompositionSummary["plan"]>): Map<string, number> {
  const depths = new Map<string, number>();
  const byId = new Map(plan.nodes.map((node) => [node.id, node]));
  const visit = (id: string, trail: Set<string>): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (trail.has(id)) return 0;
    trail.add(id);
    const node = byId.get(id);
    const depth = node && node.dependsOn.length ? 1 + Math.max(...node.dependsOn.map((dep) => visit(dep, trail))) : 0;
    depths.set(id, depth);
    return depth;
  };
  for (const node of plan.nodes) visit(node.id, new Set());
  return depths;
}

export function CompositionTab({
  runs,
  loading,
  busy,
  onStart,
  onControl,
}: {
  runs: CompositionSummary[];
  loading: boolean;
  busy: string | null;
  onStart: (input: { goal: string; execute: boolean }) => void;
  onControl: (id: string, action: "approve" | "clarify" | "cancel", answers?: string, expectedPricePlans?: Record<string, string | null>) => void;
}) {
  const [goal, setGoal] = useState("");
  const [planOnly, setPlanOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = runs.find((run) => run.id === selectedId) ?? runs[0] ?? null;

  return (
    <div className="space-y-3">
      <form
        className="space-y-2 rounded-xl border border-white/10 bg-[#14141a] p-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!goal.trim()) return;
          onStart({ goal, execute: !planOnly });
          setGoal("");
        }}
      >
        <p className="text-[11px] font-medium text-zinc-200">목표</p>
        <textarea
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          rows={3}
          placeholder="달성하려는 일을 적어주세요. 등록된 Action 중 필요한 것을 찾아 순서를 계획합니다."
          className={`${FIELD_CLASS} resize-none`}
        />
        <label className="flex items-center gap-2 text-[10px] text-zinc-500">
          <input type="checkbox" checked={planOnly} onChange={(event) => setPlanOnly(event.target.checked)} />
          계획만 세우기 (Action을 실행하지 않음)
        </label>
        <div className="flex justify-end">
          <PrimaryButton type="submit" disabled={!goal.trim() || busy === "composition:create"}>
            {busy === "composition:create" ? "등록 중…" : planOnly ? "계획 만들기" : "계획하고 실행"}
          </PrimaryButton>
        </div>
      </form>

      {loading && runs.length === 0 ? <Shimmer /> : null}
      {!loading && runs.length === 0 ? <Empty>아직 조합 실행이 없습니다. 목표를 입력하면 Action을 골라 순서를 만듭니다.</Empty> : null}

      {runs.length > 0 ? (
        <ul className="space-y-1">
          {runs.map((run) => (
            <li key={run.id}>
              <button
                type="button"
                onClick={() => setSelectedId(run.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[11px] ${
                  selected?.id === run.id ? "bg-violet-500/15 text-violet-50" : "bg-white/5 text-zinc-300 hover:bg-white/10"
                }`}
              >
                <span className="truncate">{run.goal}</span>
                <Chip tone={statusTone(run.status)}>{STATUS_LABEL[run.status] ?? run.status}</Chip>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {selected ? <CompositionDetail run={selected} busy={busy} onControl={onControl} /> : null}
    </div>
  );
}

function CompositionDetail({
  run,
  busy,
  onControl,
}: {
  run: CompositionSummary;
  busy: string | null;
  onControl: (id: string, action: "approve" | "clarify" | "cancel", answers?: string, expectedPricePlans?: Record<string, string | null>) => void;
}) {
  const [answers, setAnswers] = useState("");
  const inFlight = run.queueStatus === "queued" || run.queueStatus === "claimed" || run.queueStatus === "running";
  const depths = run.plan ? nodeDepths(run.plan) : new Map<string, number>();
  const nodeName = (actionId: string) => run.ranked.find((item) => item.actionId === actionId)?.name ?? actionId;
  const allMock = run.status === "completed" && run.mockSteps > 0 && run.liveSteps === 0;
  const questions = run.understanding?.clarifyingQuestions ?? [];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
        <Chip tone={statusTone(run.status)}>{STATUS_LABEL[run.status] ?? run.status}</Chip>
        {run.queueStatus ? <Chip tone="info">큐 {run.queueStatus}{run.phase ? ` · ${run.phase}` : ""}</Chip> : null}
        {inFlight || run.status === "awaiting_approval" || run.status === "awaiting_clarification" ? (
          <GhostButton onClick={() => onControl(run.id, "cancel")} disabled={busy !== null}>
            중단
          </GhostButton>
        ) : null}
      </div>
      <p className="text-[11px] text-zinc-400">{run.message}</p>

      <Section title="1. 목표 이해" muted={!run.understanding}>
        {run.understanding ? (
          <>
            <p>
              의도 <span className="text-zinc-200">{run.understanding.intent}</span>
              {run.understanding.domain ? ` · 도메인 ${run.understanding.domain}` : ""}
            </p>
            <p>필요 능력 {run.understanding.requiredCapabilities.join(", ") || "—"}</p>
            <p>
              알려진 입력 {Object.keys(run.understanding.knownInputs).join(", ") || "없음"}
              <span className="text-[10px] text-zinc-600"> · 없는 입력은 만들어내지 않습니다</span>
            </p>
          </>
        ) : (
          <p>{inFlight ? "목표를 분석하는 중…" : "대기"}</p>
        )}
        {run.status === "awaiting_clarification" ? (
          <div className="space-y-1.5 rounded-lg bg-amber-500/10 p-2">
            <p className="text-amber-200">추가 정보가 필요합니다</p>
            {questions.map((question, index) => (
              <p key={`${index}-${question.slice(0, 20)}`} className="text-zinc-300">
                · {question}
              </p>
            ))}
            <textarea
              value={answers}
              onChange={(event) => setAnswers(event.target.value)}
              rows={2}
              placeholder="답변을 입력하세요"
              className={`${FIELD_CLASS} resize-none`}
            />
            <PrimaryButton
              disabled={!answers.trim() || busy !== null}
              onClick={() => {
                onControl(run.id, "clarify", answers);
                setAnswers("");
              }}
            >
              답변 보내고 다시 계획
            </PrimaryButton>
          </div>
        ) : null}
      </Section>

      <Section title="2. Action 선택 (신뢰 반영)" muted={run.ranked.length === 0}>
        {run.ranked.length === 0 ? <p>후보 없음</p> : null}
        {run.ranked.map((item) => (
          <div key={item.actionId} className={`rounded-lg bg-black/20 p-1.5 ${item.excluded ? "opacity-70" : ""}`}>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-zinc-200">{item.name}</span>
              <Chip tone={item.excluded ? "bad" : "ok"}>{item.excluded ? "제외" : "선택 후보"}</Chip>
              {item.governanceState ? <Chip>{item.governanceState}</Chip> : <Chip tone="warn">거버넌스 없음</Chip>}
              {item.trustScore !== null ? (
                <Chip title="품질 지표이며 안전 인증이 아닙니다">품질 {item.trustScore.toFixed(0)}</Chip>
              ) : null}
              {item.securityVerdict ? <Chip tone={verdictTone(item.securityVerdict)}>보안 {item.securityVerdict}</Chip> : null}
              {item.network?.listed ? (
                <Chip tone={item.network.allowed ? (item.network.free ? "ok" : "info") : "warn"} title={item.network.reason}>
                  {item.network.allowed
                    ? item.network.free
                      ? "Hub · 무료"
                      : `Hub · ${item.network.priceDisplay ?? "유료"}`
                    : `Hub · ${item.network.code ?? "사용 불가"}`}
                </Chip>
              ) : null}
              {item.network?.licenseKind ? <Chip title="라이선스 종류">{item.network.licenseKind}</Chip> : null}
            </div>
            <p className="text-[10px] text-zinc-500">{item.excluded ? item.excludeReason : item.selectionReason}</p>
          </div>
        ))}
      </Section>

      <Section title="3. 실행 그래프" muted={!run.plan}>
        {run.plan ? (
          <>
            <ol className="space-y-1">
              {run.plan.nodes.map((node) => (
                <li
                  key={node.id}
                  style={{ marginLeft: `${(depths.get(node.id) ?? 0) * 12}px` }}
                  className="rounded-lg border-l-2 border-violet-500/40 bg-black/20 px-2 py-1"
                >
                  <span className="text-zinc-200">{nodeName(node.actionId)}</span>
                  <span className="text-[10px] text-zinc-600">
                    {" "}
                    · {node.id}
                    {node.dependsOn.length ? ` ← ${node.dependsOn.join(", ")}` : " (시작)"}
                    {node.parallelGroup ? ` · 병렬 ${node.parallelGroup}` : ""}
                  </span>
                </li>
              ))}
            </ol>
            {!run.plan.validation.ok ? (
              <p className="text-red-200">계획 검증 실패: {run.plan.validation.issues.join("; ")}</p>
            ) : (
              <p className="text-[10px] text-emerald-300/80">계획 검증 통과 (순환·누락 입력 없음)</p>
            )}
          </>
        ) : (
          <p>계획 없음</p>
        )}
      </Section>

      {run.network && run.network.costs.length ? (
        <Section
          title="비용 · 라이선스 (Hub)"
          right={
            run.network.awaiting.length ? <Chip tone="warn">비용 승인 필요</Chip> : run.network.costs.some((cost) => !cost.free) ? <Chip tone="ok">비용 승인됨</Chip> : <Chip tone="ok">무료</Chip>
          }
        >
          {run.network.costs.map((cost) => (
            <p key={cost.nodeId} className="flex flex-wrap items-center gap-1">
              <span className="text-zinc-200">{nodeName(cost.actionId)}</span>
              <Chip tone={cost.free ? "ok" : "info"}>{cost.free ? "무료" : cost.display}</Chip>
              {cost.licenseKind ? <span className="text-[10px] text-zinc-600">{cost.licenseKind}</span> : null}
              {run.network?.approvedNodeIds.includes(cost.nodeId) ? <Chip tone="ok">승인됨</Chip> : null}
            </p>
          ))}
          <p className="text-[10px] text-zinc-600">
            표시 금액은 서버가 계산한 범위입니다. 승인한 가격 기준으로만 청구되며, 승인 전에는 어떤 단계도 실행되지 않습니다. 결제 제공자가 연결되지 않은 환경에서는 유료 단계가 실행되지 않거나 시뮬레이션 청구로만 기록됩니다.
          </p>
        </Section>
      ) : null}

      <Section
        title="4. 권한 · 승인"
        right={run.approval?.approvedAt ? <Chip tone="ok">승인됨</Chip> : run.status === "awaiting_approval" ? <Chip tone="warn">승인 필요</Chip> : undefined}
      >
        <p>{run.plan?.permissions.length ? run.plan.permissions.join(", ") : "요구 권한 없음"}</p>
        {run.approval?.reasons.length ? <p className="text-amber-200">{run.approval.reasons.join(" · ")}</p> : null}
        {run.status === "awaiting_approval" ? (
          <div className="flex items-center gap-2">
            <PrimaryButton
              disabled={busy !== null}
              onClick={() =>
                onControl(
                  run.id,
                  "approve",
                  undefined,
                  run.network?.awaiting.length ? Object.fromEntries(run.network.awaiting.map((item) => [item.nodeId, item.pricePlanId])) : undefined,
                )
              }
            >
              {run.network?.awaiting.length ? "비용 승인하고 실행" : "승인하고 실행"}
            </PrimaryButton>
            <span className="text-[10px] text-zinc-600">승인 전에는 어떤 단계도 실행되지 않았습니다.</span>
          </div>
        ) : null}
      </Section>

      <Section
        title="5. 실행 상태"
        muted={run.steps.length === 0}
        right={
          run.steps.length ? (
            <span className="flex gap-1">
              <Chip tone="ok">Live {run.liveSteps}</Chip>
              <Chip tone="mock">Mock {run.mockSteps}</Chip>
            </span>
          ) : undefined
        }
      >
        {run.steps.length === 0 ? <p>{inFlight ? "실행 대기 중…" : "실행된 단계가 없습니다."}</p> : null}
        {run.steps.map((step) => (
          <div key={step.nodeId} className="rounded-lg bg-black/20 p-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className={step.ok ? "text-emerald-400" : "text-red-400"}>{step.ok ? "✓" : "✗"}</span>
              <span className="text-zinc-200">{nodeName(step.actionId)}</span>
              <Chip tone={step.mock ? "mock" : "ok"} title={step.mock ? "fixture 데이터로 실행된 단계 — 실제 성공으로 집계하지 않습니다" : undefined}>
                {step.mock ? "Mock · fixture" : "Live"}
              </Chip>
              {step.attempts && step.attempts > 1 ? <Chip tone="warn">시도 {step.attempts}</Chip> : null}
              {step.usage ? (
                <Chip
                  tone={step.usage.billable ? "info" : "neutral"}
                  title={
                    step.usage.billable
                      ? step.usage.providerMode === "simulated"
                        ? "시뮬레이션 청구 — 실제 결제가 아닙니다"
                        : undefined
                      : step.mock
                        ? "샘플(fixture) 데이터로 실행되어 청구하지 않았습니다"
                        : "청구 대상이 아닙니다 (무료 · 실패 · 미검증)"
                  }
                >
                  {step.usage.billable
                    ? `${step.usage.providerMode === "live" ? "청구" : "시뮬레이션 청구"} ${formatMinor(step.usage.amountMinor, step.usage.currency)}${step.usage.replayed ? " · 재사용" : ""}`
                    : "청구 없음"}
                </Chip>
              ) : null}
              {step.durationMs !== undefined ? <span className="text-[10px] text-zinc-600">{step.durationMs}ms</span> : null}
            </div>
            <p className="text-[10px] text-zinc-500">
              {step.message}
              {step.evidenceRefs.length ? ` · 증거 ${step.evidenceRefs.length}건` : " · 증거 없음"}
            </p>
          </div>
        ))}
      </Section>

      {run.replanLog.length ? (
        <Section title="6. 재계획">
          {run.replanLog.map((entry, index) => (
            <p key={`${entry.at}-${index}`}>
              <Chip tone="warn">{entry.decision}</Chip> {entry.reason}
            </p>
          ))}
        </Section>
      ) : null}

      <Section
        title="7. 최종 검증"
        muted={!run.finalVerification}
        right={run.finalVerification ? <Chip tone={run.finalVerification.ok ? "ok" : "bad"}>{run.finalVerification.ok ? "통과" : "실패"}</Chip> : undefined}
      >
        {run.finalVerification ? <p>{run.finalVerification.detail}</p> : <p>검증 전</p>}
        {allMock ? <p className="text-sky-200">성공한 모든 단계가 fixture(모의) 데이터입니다. 실제 데이터 성공으로 집계하지 않습니다.</p> : null}
      </Section>
    </div>
  );
}
