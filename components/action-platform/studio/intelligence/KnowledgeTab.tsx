"use client";

import { useState } from "react";
import type { KnowledgeSummary } from "@/lib/action-platform/knowledge-learning/summary";
import type { KnowledgeExtraction, KnowledgeFieldProvenance } from "@/lib/action-platform/knowledge-learning/types";
import type { KnowledgeSourceChoice } from "@/components/action-platform/studio/hooks/useStudioIntelligence";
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

const SOURCE_LABEL: Record<KnowledgeSourceChoice, string> = {
  nl_description: "자연어 설명",
  document: "문서",
  code: "코드",
  sample_data: "샘플 데이터",
};

const PROVENANCE: Record<KnowledgeFieldProvenance, { label: string; tone: Tone }> = {
  user_stated: { label: "사용자 명시", tone: "ok" },
  doc_confirmed: { label: "문서 확인", tone: "ok" },
  observed_from_run: { label: "실행 관찰", tone: "info" },
  ai_inferred: { label: "AI 추정", tone: "warn" },
  unconfirmed: { label: "미확인", tone: "bad" },
};

const EXTRACTION_FIELDS: Array<[keyof KnowledgeExtraction, string]> = [
  ["intent", "의도"],
  ["domain", "도메인"],
  ["target", "대상"],
  ["inputs", "입력"],
  ["preconditions", "사전 조건"],
  ["businessRules", "업무 규칙"],
  ["procedure", "절차"],
  ["expectedEffects", "기대 효과"],
  ["stateTransitions", "상태 전이"],
  ["outputs", "출력"],
  ["exceptions", "예외"],
  ["permissions", "권한"],
  ["verificationCriteria", "검증 기준"],
  ["recoveryStrategy", "복구 전략"],
];

const JOB_LABEL: Record<string, string> = {
  QUEUED: "대기",
  EXTRACTING: "추출 중",
  STRUCTURING: "구조화 중",
  GENERATING: "구현 생성 중",
  TESTING: "테스트 중",
  VERIFYING: "검증 중",
  WAITING_FOR_APPROVAL: "승인 대기",
  COMPLETED: "완료",
  FAILED: "실패",
  CANCELLED: "중단",
};

function jobTone(status: string): Tone {
  if (status === "COMPLETED") return "ok";
  if (status === "FAILED") return "bad";
  if (status === "CANCELLED") return "neutral";
  if (status === "WAITING_FOR_APPROVAL") return "warn";
  return "info";
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.length ? value.join(" · ") : "—";
  return String(value);
}

export function KnowledgeTab({
  rows,
  loading,
  busy,
  onStart,
  onControl,
}: {
  rows: KnowledgeSummary[];
  loading: boolean;
  busy: string | null;
  onStart: (input: { title: string; kind: KnowledgeSourceChoice; body: string; allowRealRuntimeTest: boolean }) => void;
  onControl: (id: string, action: "approve" | "reject" | "publish" | "cancel", note?: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<KnowledgeSourceChoice>("nl_description");
  const [body, setBody] = useState("");
  const [allowReal, setAllowReal] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0] ?? null;
  const creating = busy === "knowledge:create";

  return (
    <div className="space-y-3">
      <form
        className="space-y-2 rounded-xl border border-white/10 bg-[#14141a] p-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!body.trim()) return;
          onStart({ title: title.trim() || body.trim().slice(0, 40), kind, body, allowRealRuntimeTest: allowReal });
          setBody("");
          setTitle("");
        }}
      >
        <p className="text-[11px] font-medium text-zinc-200">A. 입력</p>
        <div className="flex gap-1.5">
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="제목 (선택)" className={FIELD_CLASS} />
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as KnowledgeSourceChoice)}
            className="rounded-xl border border-white/10 bg-[#16161c] px-2 text-[11px] text-zinc-200"
          >
            {(Object.keys(SOURCE_LABEL) as KnowledgeSourceChoice[]).map((key) => (
              <option key={key} value={key}>
                {SOURCE_LABEL[key]}
              </option>
            ))}
          </select>
        </div>
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={4}
          placeholder="업무 절차, 규칙, 문서, 코드, 샘플 데이터를 붙여넣으세요. 비밀값·개인정보는 저장 전에 마스킹됩니다."
          className={`${FIELD_CLASS} resize-none`}
        />
        <label className="flex items-start gap-2 text-[10px] text-zinc-500">
          <input type="checkbox" checked={allowReal} onChange={(event) => setAllowReal(event.target.checked)} className="mt-0.5" />
          <span>
            실제 런타임 테스트 허용 — 끄면 Mock 테스트만 실행하고, 실제 테스트는 “건너뜀”으로 표시됩니다.
          </span>
        </label>
        <div className="flex items-center justify-between">
          <p className="text-[10px] text-zinc-600">추출된 코드는 자동 실행되지 않습니다.</p>
          <PrimaryButton type="submit" disabled={!body.trim() || creating}>
            {creating ? "등록 중…" : "학습 시작"}
          </PrimaryButton>
        </div>
      </form>

      {loading && rows.length === 0 ? <Shimmer /> : null}
      {!loading && rows.length === 0 ? <Empty>아직 학습한 지식이 없습니다. 위에서 업무 지식을 입력하면 Action 후보로 구조화합니다.</Empty> : null}

      {rows.length > 0 ? (
        <ul className="space-y-1">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => setSelectedId(row.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[11px] ${
                  selected?.id === row.id ? "bg-violet-500/15 text-violet-50" : "bg-white/5 text-zinc-300 hover:bg-white/10"
                }`}
              >
                <span className="truncate">{row.title}</span>
                <Chip tone={jobTone(row.jobStatus)}>{JOB_LABEL[row.jobStatus] ?? row.jobStatus}</Chip>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {selected ? <KnowledgeDetail row={selected} busy={busy} onControl={onControl} /> : null}
    </div>
  );
}

function KnowledgeDetail({
  row,
  busy,
  onControl,
}: {
  row: KnowledgeSummary;
  busy: string | null;
  onControl: (id: string, action: "approve" | "reject" | "publish" | "cancel", note?: string) => void;
}) {
  const inFlight = row.queueStatus === "queued" || row.queueStatus === "claimed" || row.queueStatus === "running";
  const canApprove = row.lifecycle === "VERIFIED" && row.approval.status === "pending";
  const canReject = row.approval.status === "pending" && !inFlight && row.jobStatus !== "CANCELLED";
  const canPublish = row.approval.status === "approved" && !row.publishedActionId;
  const mock = row.mockTestResult;
  const real = row.realTestResult;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500">
        <Chip tone={jobTone(row.jobStatus)}>{JOB_LABEL[row.jobStatus] ?? row.jobStatus}</Chip>
        <Chip>생명주기 {row.lifecycle}</Chip>
        {row.queueStatus ? <Chip tone="info">큐 {row.queueStatus}{row.phase ? ` · ${row.phase}` : ""}</Chip> : null}
        <span>v{row.version}</span>
        {inFlight ? <GhostButton onClick={() => onControl(row.id, "cancel")} disabled={busy !== null}>중단</GhostButton> : null}
      </div>
      <p className="text-[11px] text-zinc-400">{row.message}</p>

      <Section title="A. 입력" muted={row.inputs.length === 0}>
        {row.inputs.map((input) => (
          <p key={input.id}>
            <Chip>{SOURCE_LABEL[input.kind as KnowledgeSourceChoice] ?? input.kind}</Chip> {input.title}
          </p>
        ))}
      </Section>

      <Section title="B. 지식 추출" muted={!row.extraction} right={<span className="text-[10px] text-zinc-600">출처 태그 포함</span>}>
        {row.extraction ? (
          <ul className="space-y-1.5">
            {EXTRACTION_FIELDS.map(([key, label]) => {
              const field = row.extraction?.[key];
              if (!field) return null;
              const meta = PROVENANCE[field.provenance];
              return (
                <li key={key} className="rounded-lg bg-black/20 p-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-zinc-300">{label}</span>
                    <span className="flex items-center gap-1">
                      <Chip tone={meta.tone}>{meta.label}</Chip>
                      <span className="text-[10px] text-zinc-600">{Math.round(field.confidence * 100)}%</span>
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-zinc-400">{renderValue(field.value)}</p>
                  {field.notes ? <p className="text-[10px] text-zinc-600">{field.notes}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>{inFlight ? "추출 중…" : "아직 추출되지 않았습니다."}</p>
        )}
      </Section>

      <Section title="C. Action 분해" muted={row.candidates.length === 0}>
        {row.candidates.length === 0 ? <p>후보 없음</p> : null}
        {row.candidates.map((candidate) => (
          <div key={candidate.id} className="space-y-1 rounded-lg bg-black/20 p-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-zinc-200">{candidate.title}</span>
              {candidate.reuseActionId ? <Chip tone="info">기존 Action 재사용 {candidate.reuseActionId}</Chip> : <Chip tone="ok">신규</Chip>}
            </div>
            <p>{candidate.summary}</p>
            {candidate.reuseReason ? <p className="text-[10px] text-zinc-600">{candidate.reuseReason}</p> : null}
            <p className="text-[10px] text-zinc-500">
              권한 {candidate.permissions.join(", ") || "없음"} · 부작용 {candidate.sideEffects.join(", ") || "없음"}
            </p>
            {candidate.needsConfirmation.length ? (
              <p className="text-[10px] text-amber-200">확인 필요: {candidate.needsConfirmation.join(" · ")}</p>
            ) : null}
          </div>
        ))}
      </Section>

      <Section title="D. 구현" muted={!row.candidates.some((candidate) => candidate.generatedCode)}>
        {row.candidates.map((candidate) =>
          candidate.generatedCode ? (
            <details key={candidate.id} className="rounded-lg bg-black/20 p-1.5">
              <summary className="cursor-pointer text-zinc-300">
                {candidate.title} · 코드 보기 (자동 실행되지 않음)
              </summary>
              <p className="mt-1 text-[10px] text-zinc-600">
                Harness {candidate.harnessBinding ?? "—"} · 런타임 {candidate.runtimeRequirements.join(", ") || "—"} · 의존성{" "}
                {candidate.dependencies.join(", ") || "없음"}
              </p>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-400">{candidate.generatedCode}</pre>
              {candidate.generatedTests ? (
                <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-500">{candidate.generatedTests}</pre>
              ) : null}
            </details>
          ) : null,
        )}
        {!row.candidates.some((candidate) => candidate.generatedCode) ? <p>아직 생성된 구현이 없습니다.</p> : null}
      </Section>

      <Section title="E. 검증" muted={!mock && !real}>
        <div className="flex flex-wrap gap-1.5">
          <Chip tone={mock ? (mock.ok ? "mock" : "bad") : "neutral"}>Mock 테스트 {mock ? (mock.ok ? "통과" : "실패") : "대기"}</Chip>
          <Chip tone={real ? (real.skipped ? "warn" : real.ok ? "ok" : "bad") : "neutral"}>
            실제 런타임 {real ? (real.skipped ? "건너뜀" : real.ok ? "통과" : "실패") : "대기"}
          </Chip>
        </div>
        {mock ? <p>Mock: {mock.detail}</p> : null}
        {real ? (
          <p>
            실제: {real.detail}
            {real.skipped && real.reason ? ` — ${real.reason}` : ""}
          </p>
        ) : null}
        {mock?.ok && (!real || real.skipped || !real.ok) ? (
          <p className="text-[10px] text-amber-200/80">Mock 통과만으로는 실제 동작을 보증하지 않습니다.</p>
        ) : null}
        {row.evidenceRefs.length ? <p className="text-[10px] text-zinc-600">증거 {row.evidenceRefs.length}건</p> : null}
      </Section>

      <Section title="F. 승인 · 게시" right={<Chip tone={row.approval.status === "approved" ? "ok" : row.approval.status === "rejected" ? "bad" : "warn"}>{row.approval.status === "approved" ? "승인됨" : row.approval.status === "rejected" ? "거부됨" : "승인 대기"}</Chip>}>
        <p className="text-[10px] text-zinc-500">승인과 게시는 별도 단계입니다. 승인 전에는 일반 사용으로 게시되지 않으며, 새 Action은 거버넌스 DRAFT로 시작합니다.</p>
        {row.publishedActionId ? (
          <p className="text-emerald-300">
            게시됨 · {row.publishedActionId}
            {row.publishedVersion ? ` v${row.publishedVersion}` : ""}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          <PrimaryButton disabled={!canApprove || busy !== null} onClick={() => onControl(row.id, "approve")}>
            승인
          </PrimaryButton>
          <GhostButton disabled={!canReject || busy !== null} onClick={() => onControl(row.id, "reject", "rejected in studio")}>
            거부
          </GhostButton>
          <PrimaryButton
            disabled={!canPublish || busy !== null}
            onClick={() => onControl(row.id, "publish")}
          >
            게시
          </PrimaryButton>
        </div>
        {!canApprove && row.approval.status === "pending" && !inFlight ? (
          <p className="text-[10px] text-zinc-600">승인은 검증(VERIFIED)을 통과한 뒤에만 가능합니다.</p>
        ) : null}
      </Section>

      {row.history.length ? (
        <details className="text-[10px] text-zinc-600">
          <summary className="cursor-pointer">이력 {row.history.length}건</summary>
          <ul className="mt-1 space-y-0.5">
            {row.history.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                {item.kind} · {item.note}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
