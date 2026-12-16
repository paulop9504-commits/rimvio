"use client";

import { harnessPhaseLabel, type ConsoleTab, type TaskSummary } from "@/components/action-platform/studio/types/studio-ui";

export type TerminalRun = {
  id: string;
  command: string;
  status: "running" | "exited" | "killed";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  startedAt: string;
  finishedAt: string | null;
};

export type TerminalSession = {
  cwd: string;
  summary: string;
  commands: Array<{ id: string; label: string; command: string }>;
  unsupported: string[];
  runs: TerminalRun[];
  pending: boolean;
  onRun: (command: string) => void;
  onStop: (id: string) => void;
};

function runText(run: TerminalRun, cwd: string): string {
  const elapsed = run.finishedAt
    ? `${Math.max(0, new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime())}ms`
    : "실행 중";
  return [
    `$ ${run.command}`,
    `작업 디렉터리 ${cwd}`,
    `상태 ${run.status}${run.exitCode === null ? "" : ` · 종료 ${run.exitCode}`} · ${elapsed}`,
    run.stdout,
    run.stderr,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function panelText(
  consoleTab: ConsoleTab,
  log: string,
  error: string | null,
  task: TaskSummary | null,
  session: TerminalSession | null,
): string {
  if (consoleTab === "problems") {
    const issues = [
      error,
      ...(task?.guideline?.passed === false ? task.guideline.issues : []),
      ...(task?.verificationResults?.checks?.filter((check) => !check.passed).map((check) => `${check.rule} ${check.detail}`) ?? []),
    ].filter(Boolean);
    return issues.length ? issues.join("\n") : "Problems (0)";
  }
  if (consoleTab === "tests") {
    const checks = task?.verificationResults?.checks ?? [];
    if (!checks.length && !task?.guideline) return "아직 검사 결과가 없습니다.";
    return [
      task?.guideline ? (task.guideline.passed ? "guideline 통과" : `guideline: ${task.guideline.issues.join("; ")}`) : "",
      ...checks.map((check) => `${check.passed ? "통과" : "실패"} ${check.rule} ${check.detail}`),
      task?.verificationResults ? (task.verificationResults.verified ? "검증 통과" : "검증 실패") : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (consoleTab === "logs") {
    const steps = task?.executionPlan.map((step) => `${step.status} ${step.title}${step.detail ? ` — ${step.detail}` : ""}`) ?? [];
    return [task ? `${task.status} · ${task.stage}` : "", ...steps, task?.terminalLog ?? ""].filter(Boolean).join("\n") || "실행 기록이 없습니다.";
  }
  if (consoleTab === "build") {
    const builds = session?.runs.filter((run) => /npm run build|\bbuild\b/.test(run.command)) ?? [];
    if (!builds.length) return "빌드 기록이 없습니다.";
    return builds.map((run) => runText(run, session?.cwd ?? "files")).join("\n\n");
  }
  if (consoleTab === "terminal" && session?.runs.length) {
    const latest = session.runs.find((run) => run.status === "running") ?? session.runs[0];
    return latest ? runText(latest, session.cwd) : log || "터미널 출력이 없습니다.";
  }
  if (consoleTab === "output") return task?.message || log || "출력이 없습니다.";
  if (consoleTab === "debug") {
    return `stage=${task?.stage ?? "-"} harness=${harnessPhaseLabel(task?.harnessPhase)} iter=${task?.iteration ?? 0} tools=${task?.toolCalls ?? 0} repairs=${
      task?.repairAttempts ?? 0
    }\n${task?.id ?? ""}`;
  }
  return log || "터미널 출력이 없습니다.";
}

export function TerminalPanel({
  consoleTab,
  setConsoleTab,
  log,
  error,
  task,
  session = null,
}: {
  consoleTab: ConsoleTab;
  setConsoleTab: (tab: ConsoleTab) => void;
  log: string;
  error: string | null;
  task: TaskSummary | null;
  session?: TerminalSession | null;
}) {
  const text = panelText(consoleTab, log, error, task, session);
  const running = session?.runs.find((run) => run.status === "running") ?? null;
  return (
    <div className="flex h-52 shrink-0 flex-col border-t border-white/10 bg-[#08080c]">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-white/10 px-2">
        {(
          [
            ["terminal", "Terminal"],
            ["output", "Output"],
            ["problems", "Problems"],
            ["tests", "Test Results"],
            ["build", "Build Logs"],
            ["logs", "Execution Logs"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setConsoleTab(id)}
            className={`shrink-0 px-2 py-1.5 text-[11px] ${consoleTab === id ? "text-violet-300" : "text-zinc-500"}`}
          >
            {label}
          </button>
        ))}
        <span className="flex-1" />
        {running ? (
          <button type="button" className="shrink-0 text-[11px] text-zinc-200" onClick={() => session?.onStop(running.id)}>
            중단
          </button>
        ) : null}
        <button
          type="button"
          className="shrink-0 text-[11px] text-zinc-500"
          onClick={() => void navigator.clipboard.writeText(text)}
        >
          복사
        </button>
      </div>
      {session ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-1 text-[10px] text-zinc-500">
          <span>작업 디렉터리 {session.cwd}</span>
          <span className="truncate">{session.summary}</span>
          {session.unsupported.length ? <span>실행 안 함 {session.unsupported.slice(0, 3).join(", ")}</span> : null}
          {session.commands.map((item) => (
            <button key={item.id} type="button" className="text-violet-200" disabled={session.pending} onClick={() => session.onRun(item.command)}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-5 text-zinc-400">{text}</pre>
    </div>
  );
}
