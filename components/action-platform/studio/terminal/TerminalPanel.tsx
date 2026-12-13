"use client";

import type { ConsoleTab, TaskSummary } from "@/components/action-platform/studio/types/studio-ui";

export function TerminalPanel({
  consoleTab,
  setConsoleTab,
  log,
  error,
  task,
}: {
  consoleTab: ConsoleTab;
  setConsoleTab: (tab: ConsoleTab) => void;
  log: string;
  error: string | null;
  task: TaskSummary | null;
}) {
  return (
    <div className="flex h-40 shrink-0 flex-col border-t border-white/10 bg-[#08080c]">
      <div className="flex gap-1 border-b border-white/10 px-2">
        {(
          [
            ["terminal", "Terminal"],
            ["problems", "Problems"],
            ["output", "Output"],
            ["debug", "Debug Console"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setConsoleTab(id)}
            className={`px-2 py-1.5 text-[11px] ${consoleTab === id ? "text-violet-300" : "text-zinc-500"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-3 font-mono text-[11px] leading-5 text-zinc-400">
        {consoleTab === "problems"
          ? error || (task?.guideline?.passed === false ? task.guideline.issues.join("\n") : "Problems (0)")
          : consoleTab === "debug"
            ? `stage=${task?.stage ?? "-"} iter=${task?.iteration ?? 0} tools=${task?.toolCalls ?? 0} repairs=${
                task?.repairAttempts ?? 0
              }\n${task?.id ?? ""}`
            : log}
      </pre>
    </div>
  );
}
