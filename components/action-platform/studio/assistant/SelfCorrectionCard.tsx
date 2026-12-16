"use client";

import type { TaskSummary } from "@/components/action-platform/studio/types/studio-ui";

const STRATEGY_LABEL: Record<string, string> = {
  RETRY_WITH_SAME_INPUT: "같은 입력으로 재시도",
  RETRY_WITH_CORRECTED_INPUT: "입력을 고쳐 재시도",
  REPAIR_ENVIRONMENT: "환경 복구",
  REINITIALIZE_HARNESS: "Harness 재초기화",
  REPLAN_ACTION_SEQUENCE: "Action 순서 재계획",
  USE_EXISTING_FALLBACK: "기존 대체 경로 사용",
  REQUEST_USER_APPROVAL: "사용자 승인 요청",
  STOP_AND_REPORT: "중단 후 보고",
};

const RESULT_STYLE: Record<string, string> = {
  fixed: "text-emerald-300",
  same: "text-amber-200",
  worse: "text-red-300",
  stopped: "text-zinc-400",
};

function riskStyle(risk?: string): string {
  if (risk === "high") return "bg-red-500/15 text-red-200";
  if (risk === "medium") return "bg-amber-500/15 text-amber-200";
  return "bg-emerald-500/15 text-emerald-200";
}

function summarizeInput(input?: Record<string, unknown>): string {
  if (!input) return "";
  return Object.entries(input)
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" ")
    .slice(0, 120);
}

/**
 * Phase 10/9 surface: what failed, why (RCA, with confidence), what the Agent will do about it,
 * and — for gated calls — the human decision. Approval is bound to the exact call shown.
 */
export function SelfCorrectionCard({
  task,
  busy,
  onResolveApproval,
}: {
  task: TaskSummary;
  busy: boolean;
  onResolveApproval: (approvalId: string, decision: "approve" | "reject") => void;
}) {
  const sc = task.selfCorrection;
  const pending = (task.approvals ?? []).filter((item) => item.status === "pending");
  const decided = (task.approvals ?? []).filter((item) => item.status !== "pending");
  if (!sc?.lastFailure && pending.length === 0 && decided.length === 0) return null;

  const failure = sc?.lastFailure ?? null;
  const analysis = sc?.lastAnalysis ?? null;
  const plan = sc?.lastPlan ?? null;

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-white/10 bg-black/20 p-2.5 text-[10px] text-zinc-400">
      {failure ? (
        <section className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[11px] font-medium text-amber-200">오류 감지</p>
            <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-zinc-200">{failure.type ?? "UNKNOWN"}</span>
            {failure.severity ? <span className={`rounded-full px-1.5 py-0.5 ${riskStyle(failure.severity)}`}>{failure.severity}</span> : null}
            <span className="text-zinc-500">
              {failure.retryable ? "재시도 가능" : "재시도 불가"} · {failure.recoverable ? "복구 가능" : "복구 불가"}
            </span>
          </div>
          <p className="text-zinc-300">{failure.message}</p>
          {failure.evidenceRefs?.length ? <p className="text-zinc-600">증거 {failure.evidenceRefs.length}건</p> : null}
        </section>
      ) : null}

      {analysis ? (
        <section className="space-y-1 border-t border-white/5 pt-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-zinc-200">원인 분석</p>
            <span className="text-zinc-500">
              신뢰도 {Math.round((analysis.confidence ?? 0) * 100)}%
              {analysis.confidence !== undefined && analysis.confidence < 0.5 ? " · 추정" : ""}
            </span>
          </div>
          <p>
            <span className="text-zinc-500">문제 </span>
            {analysis.detectedProblem}
          </p>
          <p>
            <span className="text-zinc-500">추정 원인 </span>
            {analysis.probableRootCause}
          </p>
          {analysis.affectedComponent ? (
            <p>
              <span className="text-zinc-500">영향 </span>
              {analysis.affectedComponent}
            </p>
          ) : null}
          {analysis.supportingEvidence?.length ? (
            <ul className="list-disc space-y-0.5 pl-3.5 text-zinc-500">
              {analysis.supportingEvidence.slice(0, 4).map((line, index) => (
                <li key={`${index}-${line.slice(0, 24)}`}>{line}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {plan ? (
        <section className="space-y-1 border-t border-white/5 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[11px] font-medium text-zinc-200">복구 계획</p>
            <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-violet-100">
              {STRATEGY_LABEL[plan.strategy ?? ""] ?? plan.strategy}
            </span>
            {plan.risk ? <span className={`rounded-full px-1.5 py-0.5 ${riskStyle(plan.risk)}`}>위험 {plan.risk}</span> : null}
            {sc?.maxAttempts ? (
              <span className="text-zinc-500">
                시도 {sc.attempt ?? 0}/{sc.maxAttempts}
              </span>
            ) : null}
          </div>
          {plan.reason ? <p>{plan.reason}</p> : null}
          {plan.steps?.length ? (
            <ol className="list-decimal space-y-0.5 pl-3.5 text-zinc-500">
              {plan.steps.map((step, index) => (
                <li key={`${index}-${step.slice(0, 24)}`}>{step}</li>
              ))}
            </ol>
          ) : null}
          {sc?.beforeSnapshotId ? <p className="text-zinc-600">수정 전 스냅샷 {sc.beforeSnapshotId}</p> : null}
          {sc?.message ? <p className="text-amber-200/90">{sc.message}</p> : null}
        </section>
      ) : null}

      {pending.length > 0 ? (
        <section className="space-y-1.5 border-t border-white/5 pt-2">
          <p className="text-[11px] font-medium text-amber-200">승인 필요 — 승인 전에는 실행되지 않습니다</p>
          {pending.map((item) => (
            <div key={item.id} className="space-y-1 rounded-md bg-amber-500/10 p-2">
              <p className="text-zinc-200">{item.message}</p>
              {item.tool ? (
                <p className="font-mono text-zinc-400">
                  {item.tool} {summarizeInput(item.input)}
                </p>
              ) : (
                <p className="text-zinc-500">복구 단계 승인 — 이 요청에 연결된 도구 호출은 없습니다.</p>
              )}
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onResolveApproval(item.id, "approve")}
                  className="rounded-full bg-violet-500 px-2.5 py-1 text-[10px] text-white disabled:opacity-40"
                >
                  이 호출만 승인
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onResolveApproval(item.id, "reject")}
                  className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] text-zinc-200 disabled:opacity-40"
                >
                  거부
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {decided.length > 0 ? (
        <ul className="space-y-0.5 border-t border-white/5 pt-2 text-zinc-500">
          {decided.slice(-4).map((item) => (
            <li key={item.id}>
              {item.status === "approved" ? (item.consumed ? "승인·사용됨" : "승인·대기") : "거부"} · {item.tool ?? item.kind ?? "요청"}{" "}
              {summarizeInput(item.input)}
            </li>
          ))}
        </ul>
      ) : null}

      {sc?.memory?.length ? (
        <details className="border-t border-white/5 pt-2">
          <summary className="cursor-pointer text-zinc-500">실패 기억 {sc.memory.length}건 (참고용 — 사실로 취급하지 않음)</summary>
          <ul className="mt-1 space-y-0.5">
            {sc.memory.slice(-5).map((entry) => (
              <li key={entry.id}>
                <span className="font-mono text-zinc-300">{entry.type}</span> · {entry.method} ·{" "}
                <span className={RESULT_STYLE[entry.result] ?? "text-zinc-400"}>{entry.result}</span>
                <span className="block text-zinc-600">{entry.cause}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
