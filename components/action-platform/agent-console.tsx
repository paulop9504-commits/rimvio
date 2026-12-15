"use client";

import { useState } from "react";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type Phase = { id: string; label: string; status: string; detail: string };
type Run = {
  status: "succeeded" | "failed";
  dataMode: string;
  executionMode?: string;
  dryRun?: boolean;
  osActionRuntime?: string;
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

const EXAMPLE = "이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.";

export function AgentConsole() {
  const [utterance, setUtterance] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Array<{ utterance: string; run: Run }>>([]);

  async function submit() {
    const text = utterance.trim();
    if (!text || pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/platform/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utterance: text }),
      });
      const body = (await response.json()) as { run?: Run; message?: string };
      if (!body.run) {
        setError(body.message ?? "실행하지 못했습니다.");
        return;
      }
      setRuns((current) => [...current, { utterance: text, run: body.run! }]);
      setUtterance("");
    } catch {
      setError("네트워크 오류로 실행하지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#f6f7f9] text-zinc-900">
      <PlatformNav active="agent" />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-36 pt-8">
        {runs.length === 0 ? (
          <div className="flex flex-1 flex-col justify-center">
            <h1 className="text-3xl font-semibold tracking-tight">무엇을 실행할까요</h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-500">
              Hub에 등록된 Action을 찾아 실행하고, 파일이 만들어진 뒤에만 완료로 표시합니다.
            </p>
            <button
              type="button"
              className="mt-6 w-fit rounded-full border border-black/10 bg-white px-4 py-2 text-left text-sm text-zinc-600"
              onClick={() => setUtterance(EXAMPLE)}
            >
              {EXAMPLE}
            </button>
          </div>
        ) : (
          <ol className="space-y-8">
            {runs.map((item, index) => (
              <li key={`${item.utterance}-${index}`} className="space-y-3">
                <p className="ml-auto w-fit max-w-[90%] rounded-3xl bg-white px-4 py-3 text-sm shadow-sm">{item.utterance}</p>
                <article className="rounded-3xl bg-white px-4 py-4 shadow-sm">
                  {item.run.executionMode === "dry_run" || item.run.dryRun ? (
                    <p className="mb-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Dry-run입니다. 실제 OS 조작(Paint/종료 등)은 수행되지 않았습니다.
                      {item.run.osActionRuntime ? ` · runtime=${item.run.osActionRuntime}` : ""}
                    </p>
                  ) : null}
                  {item.run.executionMode === "fixture" ||
                  (item.run.dataMode === "fixture" && item.run.executionMode !== "dry_run") ? (
                    <p className="mb-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      샘플(fixture) 데이터입니다. 실시간 시세·실제 분석 결과가 아닙니다.
                    </p>
                  ) : null}
                  {item.run.limitations?.length ? (
                    <ul className="mb-3 list-disc space-y-1 pl-4 text-xs text-zinc-500">
                      {item.run.limitations.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                  {item.run.taskProgress ? (
                    <p className="mb-3 text-sm leading-6 text-zinc-700">
                      패키지 {item.run.taskProgress.packagePublished ? "등록됨" : "없음"} · 런타임{" "}
                      {item.run.taskProgress.runtimeExecuted ? "실행됨" : "실행 전"} · 작업{" "}
                      {item.run.taskProgress.taskCompleted ? "완료" : "완료 전"} · {item.run.taskProgress.stage}
                    </p>
                  ) : null}
                  {item.run.trustedAcquisition ? (
                    <p className="mb-3 text-sm leading-6 text-zinc-700">
                      {item.run.trustedAcquisition.message} · {item.run.trustedAcquisition.packageState} · 검증{" "}
                      {item.run.trustedAcquisition.liveAssertions}
                    </p>
                  ) : null}
                  <p className="text-sm leading-6">{item.run.message}</p>
                  {item.run.desktopContract ? (
                    <p className="mt-2 text-[11px] text-zinc-400">
                      id={item.run.desktopContract.executionId} · mode=
                      {item.run.desktopContract.executionMode} · op=
                      {item.run.desktopContract.operationStatus} · platform=
                      {item.run.desktopContract.platform} · runtime=
                      {item.run.desktopContract.runtime}
                      {item.run.desktopContract.completedForReal ? " · real-completed" : " · not-real-completed"}
                    </p>
                  ) : item.run.executionMode ? (
                    <p className="mt-2 text-[11px] text-zinc-400">
                      executionMode={item.run.executionMode} · dataMode={item.run.dataMode}
                      {item.run.verificationStatus ? ` · verify=${item.run.verificationStatus}` : ""}
                    </p>
                  ) : null}
                  <ol className="mt-4 space-y-1">
                    {item.run.phases.map((phase) => (
                      <li key={phase.id} className="flex gap-3 text-xs text-zinc-500">
                        <span className="w-14 shrink-0">{phase.status}</span>
                        <span className="w-16 shrink-0 text-zinc-800">{phase.label}</span>
                        <span className="truncate">{phase.detail}</span>
                      </li>
                    ))}
                  </ol>
                  {item.run.artifacts.map((artifact) => (
                    <a
                      key={artifact.executionId}
                      href={artifact.href}
                      className="mt-4 inline-flex rounded-full bg-zinc-900 px-4 py-2 text-sm text-white"
                    >
                      {artifact.fileName} 받기
                    </a>
                  ))}
                </article>
              </li>
            ))}
          </ol>
        )}
        {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
      </main>
      <form
        className="fixed inset-x-0 bottom-0 border-t border-black/5 bg-[#f6f7f9]/95 px-4 py-4 backdrop-blur"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="mx-auto flex max-w-3xl gap-2 rounded-3xl border border-black/10 bg-white p-2 shadow-sm">
          <textarea
            value={utterance}
            onChange={(event) => setUtterance(event.target.value)}
            rows={2}
            placeholder="업무를 자연어로 입력"
            className="min-h-12 flex-1 resize-none bg-transparent px-3 py-2 text-sm outline-none"
          />
          <button
            type="submit"
            disabled={pending || utterance.trim().length === 0}
            className="self-end rounded-full bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-40"
          >
            {pending ? "실행 중" : "실행"}
          </button>
        </div>
      </form>
    </div>
  );
}
