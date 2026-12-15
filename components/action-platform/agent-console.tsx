"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path d={d} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ICON = {
  search: "M21 21l-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15z",
  pen: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z",
  hub: "M3 7h7v7H3zM14 4h7v7h-7zM14 14h7v7h-7z",
  studio: "M12 19l7-7M4 20l9-9M14 5l5 5",
  data: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  desktop: "M4 5h16v10H4zM8 19h8M12 15v4",
  up: "M12 19V5M6 11l6-6 6 6",
};

type Phase = { id: string; label: string; status: string; detail: string };
type Run = {
  status: "succeeded" | "failed";
  dataMode: string;
  executionMode?: string;
  dryRun?: boolean;
  verificationStatus?: string;
  limitations?: string[];
  desktopContract?: {
    executionId: string;
    executionMode: string;
    operationStatus: string;
    platform: string;
    runtime: string;
    actionId: string | null;
    completedForReal: boolean;
    limitations: string[];
  };
  message: string;
  trustedAcquisition?: {
    decision: string;
    actionId: string | null;
    packageState: string;
    taskCompleted: false;
    message: string;
    liveAssertions: string;
  };
  taskProgress?: {
    packagePublished: boolean;
    runtimeExecuted: boolean;
    taskCompleted: boolean;
    stage: string;
  };
  phases: Phase[];
  plan: Array<{ actionId: string; name: string }>;
  artifacts: Array<{ executionId: string; fileName: string; href: string }>;
  executions: Array<{ actionId: string; verified: boolean; output: Record<string, unknown> }>;
};

type Turn = { utterance: string; run: Run; askedReal?: boolean; continued?: boolean; follow?: "fresh" | "continue" | "show" | "next" };
type Thread = { id: string; title: string; turns: Turn[] };

const EXAMPLE = "이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.";

const PHASE_LABEL: Record<string, string> = {
  "목표 분석": "요청 확인",
  "Hub 검색": "능력 찾기",
  "Hub resource search": "능력 찾기",
  "Hub Resource Discovery": "능력 찾기",
  "Hub Action 검색": "능력 찾기",
  권한: "승인 확인",
  "Runtime 실행": "실행",
  검증: "검사",
  결과: "결과",
};

function hasHangul(value: string): boolean {
  return /[ㄱ-ㅎ가-힣]/.test(value);
}

function visiblePhases(phases: Phase[]): Array<{ label: string; failed: boolean; detail: string }> {
  const seen = new Set<string>();
  const lines: Array<{ label: string; failed: boolean; detail: string }> = [];
  for (const phase of phases) {
    const label = PHASE_LABEL[phase.label];
    if (!label || seen.has(label)) continue;
    seen.add(label);
    lines.push({
      label,
      failed: phase.status === "failed",
      detail: hasHangul(phase.detail) ? phase.detail : "",
    });
  }
  return lines;
}

function wantsPaint(run: Run): boolean {
  return run.plan.some((item) => item.actionId.includes("paint") || item.name.includes("그림판"));
}

function modeLine(run: Run, askedReal = false): string | null {
  if (run.limitations?.some((line) => line.includes("그림판을 열기만"))) {
    return "그림판을 열기만 하고 그리지는 않았습니다.";
  }
  if (askedReal && (run.executionMode === "dry_run" || run.dryRun || run.desktopContract?.operationStatus === "simulated")) {
    return "이 컴퓨터에서는 그림판을 열지 못했습니다. 연습 그림만 있습니다.";
  }
  if (run.executionMode === "dry_run" || run.dryRun || run.desktopContract?.operationStatus === "simulated") {
    return "연습 실행. 컴퓨터는 건드리지 않았습니다.";
  }
  if (run.executionMode === "fixture" || (run.dataMode === "fixture" && run.executionMode !== "live")) {
    return "샘플입니다.";
  }
  if (run.desktopContract?.operationStatus === "blocked") return "컴퓨터 조작은 승인 전입니다.";
  return null;
}

function isPractice(run: Run): boolean {
  return run.executionMode === "dry_run" || run.dryRun === true || run.desktopContract?.operationStatus === "simulated";
}

function checkLine(run: Run): string | null {
  if (isPractice(run)) return null;
  if (run.verificationStatus === "passed") return "검사 통과";
  if (run.verificationStatus === "failed") return "검사 실패";
  if (run.verificationStatus === "partial") return "검사 일부 통과";
  const verified = run.executions.filter((item) => item.verified).length;
  if (run.executions.length === 0) return null;
  if (verified === run.executions.length) return "검사 통과";
  if (verified === 0) return "검사 실패";
  return "검사 일부 통과";
}

function visibleMessage(message: string): string {
  const text = message.replace(/\s*·\s*\[executionMode=[^\]]+\]/g, "").trim();
  if (/allowRealDesktop|RIMVIO_ALLOW_|handler not registered|evidence=|replan=|needs=|@\d/.test(text)) return "";
  if (/[A-Za-z]{4,}/.test(text) && !/[ㄱ-ㅎ가-힣]/.test(text)) return "";
  return text;
}

function isPreviewable(fileName: string): boolean {
  return /\.(svg|png|bmp)$/i.test(fileName);
}

function titleFrom(utterance: string): string {
  const text = utterance.trim().replace(/\s+/g, " ");
  return text.length > 18 ? `${text.slice(0, 18)}…` : text;
}

export function AgentConsole() {
  const [utterance, setUtterance] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [confirmPaint, setConfirmPaint] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [threadsReady, setThreadsReady] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("rimvio-product-agent-threads");
      if (saved) {
        const parsed = JSON.parse(saved) as { threads?: Thread[]; activeId?: string | null };
        if (parsed.threads?.length) setThreads(parsed.threads);
        if (parsed.activeId) setActiveId(parsed.activeId);
      }
    } catch {
      /* keep the empty session */
    }
    setThreadsReady(true);
  }, []);

  useEffect(() => {
    if (!threadsReady) return;
    try {
      sessionStorage.setItem("rimvio-product-agent-threads", JSON.stringify({ threads, activeId }));
    } catch {
      /* the next request still continues on the server */
    }
  }, [threads, activeId, threadsReady]);

  const active = threads.find((thread) => thread.id === activeId) ?? null;
  const lastTurn = active?.turns[active.turns.length - 1] ?? null;

  async function submit(
    text: string,
    threadId: string | null,
    options?: { allowRealDesktop?: boolean; repeatLast?: boolean },
  ) {
    const trimmed = text.trim();
    if (!trimmed || pending) return;
    setPending(true);
    setError(null);
    setConfirmPaint(false);
    const askedReal = options?.allowRealDesktop === true;
    try {
      const response = await fetch("/api/platform/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utterance: trimmed,
          threadId,
          repeatLast: options?.repeatLast === true,
          allowRealDesktop: askedReal,
          dryRun: askedReal ? false : undefined,
        }),
      });
      const body = (await response.json()) as {
        run?: Run;
        threadId?: string;
        continued?: boolean;
        follow?: Turn["follow"];
        message?: string;
      };
      if (!body.run) {
        setError(body.message ?? "실행하지 못했습니다.");
        return;
      }
      const turn = { utterance: trimmed, run: body.run, askedReal, continued: body.continued, follow: body.follow };
      const id = body.threadId ?? threadId ?? `task-${Date.now()}`;
      setActiveId(id);
      setThreads((current) => {
        const found = current.find((thread) => thread.id === id || thread.id === threadId);
        if (!found) return [{ id, title: titleFrom(trimmed), turns: [turn] }, ...current];
        return current.map((thread) =>
          thread.id === found.id ? { ...thread, id, turns: [...thread.turns, turn] } : thread,
        );
      });
      setUtterance("");
    } catch {
      setError("네트워크 오류로 실행하지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  const primary = lastTurn?.run.artifacts[0];
  const showFile = Boolean(lastTurn && primary);
  const listed = threads.filter((thread) => thread.title.includes(query.trim()));

  function openNew() {
    setActiveId(null);
    setError(null);
    setConfirmPaint(false);
    setUtterance("");
  }

  return (
    <div className="flex h-dvh bg-[#1c1c1c] text-[#ececec]">
      <aside className="flex w-[248px] shrink-0 flex-col bg-[#141414]">
        <div className="flex items-center px-2 pt-2">
          <button
            type="button"
            aria-label="작업 찾기"
            className="flex size-8 items-center justify-center rounded-md text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Icon d={ICON.search} />
          </button>
        </div>
        {searchOpen ? (
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="작업 찾기"
            className="mx-2 mb-1 rounded-md bg-white/5 px-2 py-1.5 text-[13px] text-zinc-200 outline-none placeholder:text-zinc-500"
          />
        ) : null}
        <div className="flex flex-col px-2">
          <button
            type="button"
            className="flex h-8 items-center gap-2 rounded-md px-2 text-left text-[13px] text-zinc-100 hover:bg-white/5"
            onClick={openNew}
          >
            <span className="text-zinc-300"><Icon d={ICON.pen} /></span>
            새 작업
          </button>
          <Link href="/platform/hub" prefetch={false} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-zinc-300 hover:bg-white/5">
            <span className="text-zinc-500"><Icon d={ICON.hub} /></span>
            Hub
          </Link>
          <Link href="/platform/studio" prefetch={false} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-zinc-300 hover:bg-white/5">
            <span className="text-zinc-500"><Icon d={ICON.studio} /></span>
            Studio
          </Link>
          <Link href="/platform/data" prefetch={false} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-zinc-300 hover:bg-white/5">
            <span className="text-zinc-500"><Icon d={ICON.data} /></span>
            Data
          </Link>
          <Link href="/platform/hybrid" prefetch={false} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-zinc-300 hover:bg-white/5">
            <span className="text-zinc-500"><Icon d={ICON.desktop} /></span>
            Desktop
          </Link>
        </div>
        <p className="px-4 pb-1 pt-4 text-[11px] text-zinc-500">작업</p>
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          <p className="flex h-8 items-center gap-2 px-2 text-[13px] text-zinc-200">
            <span className="size-3.5 shrink-0 rounded-[4px] bg-violet-500" />
            Rimvio
          </p>
          <ul>
            {listed.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(thread.id);
                    setConfirmPaint(false);
                  }}
                  className={`flex w-full items-center rounded-md py-1.5 pl-8 pr-2 text-left text-[13px] ${
                    thread.id === activeId ? "bg-[#2a2a2a] text-white" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                  {thread.turns.length > 1 ? (
                    <span className="ml-2 shrink-0 text-[11px] text-zinc-500">{thread.turns.length}단계</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center gap-2 px-4 text-[13px]">
          <span className="text-zinc-300">Rimvio</span>
          {active ? <span className="min-w-0 truncate rounded-md bg-[#2a2a2a] px-2 py-1 text-zinc-100">{active.title}</span> : null}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[760px] px-6 py-2">
            {active && active.turns.length > 0 ? (
              <ol className="space-y-6">
                {active.turns.map((turn, index) => {
                  const notice = modeLine(turn.run, turn.askedReal);
                  const check = checkLine(turn.run);
                  const phases = visiblePhases(turn.run.phases);
                  return (
                    <li key={`${turn.utterance}-${index}`} className="space-y-2 text-sm leading-6 text-zinc-300">
                      <p className="text-zinc-100">{turn.utterance}</p>
                      {turn.follow === "show" ? (
                        <p className="text-zinc-400">이전 결과를 다시 열었습니다.</p>
                      ) : turn.follow === "next" ? (
                        <p className="text-zinc-400">
                          {turn.run.phases.find((phase) => phase.id === "source")?.detail
                            ? `이전 결과 ${turn.run.phases.find((phase) => phase.id === "source")?.detail}를 두고 다음 작업을 실행했습니다.`
                            : "이전 결과를 두고 다음 작업을 실행했습니다."}
                        </p>
                      ) : turn.continued ? (
                        <p className="text-zinc-400">이전 작업을 이어서 실행했습니다.</p>
                      ) : null}
                      {notice ? <p className="text-zinc-400">{notice}</p> : null}
                      {turn.run.status === "failed" ? (
                        <p className={turn.run.executionMode === "unsupported" ? "text-zinc-300" : "text-red-300"}>
                          {visibleMessage(turn.run.message) || "실행하지 못했습니다."}
                        </p>
                      ) : null}
                      {phases.some((phase) => phase.failed) ? (
                        <p className="text-red-300">{phases.find((phase) => phase.failed)?.label} 실패</p>
                      ) : null}
                      {check ? <p>{check}</p> : null}
                      {turn.run.executionMode === "unsupported" ? null : turn.run.artifacts.length === 0 ? (
                        <p className="text-zinc-500">저장 확인 전</p>
                      ) : (
                        <ul className="space-y-2">
                          {turn.run.artifacts.map((artifact) => (
                            <li key={artifact.executionId} className="space-y-1">
                              {isPreviewable(artifact.fileName) ? (
                                <img
                                  src={`${artifact.href}?preview=1`}
                                  alt={artifact.fileName}
                                  className="max-h-64 max-w-full rounded-lg bg-white"
                                />
                              ) : null}
                              <a href={artifact.href} className="text-zinc-400 underline-offset-4 hover:underline">
                                {artifact.fileName}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
                {pending ? <li className="text-sm text-zinc-500">실행 중</li> : null}
              </ol>
            ) : null}
            {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}
          </div>
        </div>
        <div className="px-6 pb-4">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {!active ? (
                <button
                  type="button"
                  className="max-w-full truncate rounded-full border border-white/10 px-3 py-1 text-left text-xs text-zinc-400 hover:bg-white/5"
                  onClick={() => setUtterance(EXAMPLE)}
                >
                  {EXAMPLE}
                </button>
              ) : null}
              {lastTurn && showFile && primary ? (
                <a href={primary.href} className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-200 hover:bg-white/5">
                  결과 열기
                </a>
              ) : null}
              {lastTurn && showFile && isPractice(lastTurn.run) && wantsPaint(lastTurn.run) ? (
                confirmPaint ? (
                  <>
                    <span className="text-xs text-zinc-400">이 컴퓨터의 그림판을 엽니다.</span>
                    <button
                      type="button"
                      disabled={pending}
                      className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-100 disabled:opacity-40"
                      onClick={() => void submit(lastTurn.utterance, active?.id ?? null, { allowRealDesktop: true, repeatLast: true })}
                    >
                      열기
                    </button>
                    <button
                      type="button"
                      className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-400"
                      onClick={() => setConfirmPaint(false)}
                    >
                      취소
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-200 disabled:opacity-40"
                    onClick={() => setConfirmPaint(true)}
                  >
                    그림판에서 실행
                  </button>
                )
              ) : null}
              {lastTurn && !showFile ? (
                <button
                  type="button"
                  disabled={pending}
                  className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-200 disabled:opacity-40"
                  onClick={() => void submit(lastTurn.utterance, active?.id ?? null)}
                >
                  다시 실행
                </button>
              ) : null}
            </div>
            <form
              className="rounded-2xl border border-white/10 bg-[#2a2a2a] px-3 pb-2 pt-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submit(utterance, activeId);
              }}
            >
              <textarea
                value={utterance}
                onChange={(event) => setUtterance(event.target.value)}
                rows={2}
                placeholder={active ? "이어서 입력" : "무엇을 실행할까요"}
                className="min-h-12 w-full resize-none bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
              />
              <div className="flex items-center justify-end">
                <button
                  type="submit"
                  aria-label="보내기"
                  disabled={pending || utterance.trim().length === 0}
                  className="flex size-7 items-center justify-center rounded-full bg-white text-zinc-900 disabled:bg-white/10 disabled:text-zinc-500"
                >
                  <Icon d={ICON.up} />
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
