"use client";

import { SelfCorrectionCard } from "@/components/action-platform/studio/assistant/SelfCorrectionCard";
import {
  harnessPhaseLabel,
  type AgentMode,
  type ChatMessage,
  type ModelFamily,
  type TaskSummary,
} from "@/components/action-platform/studio/types/studio-ui";

export function StudioAssistant({
  mode,
  setMode,
  modelFamily,
  setModelFamily,
  manualModel,
  setManualModel,
  models,
  utterance,
  setUtterance,
  chat,
  task,
  pending,
  projectName,
  onSubmit,
  onOpenCode,
  onDeployFocus,
  onCancel,
  onResolveApproval,
  onOpenFile,
}: {
  mode: AgentMode;
  setMode: (mode: AgentMode) => void;
  modelFamily: ModelFamily;
  setModelFamily: (family: ModelFamily) => void;
  manualModel: string;
  setManualModel: (id: string) => void;
  models: Array<{ id: string; provider: string; displayName: string }>;
  utterance: string;
  setUtterance: (value: string) => void;
  chat: ChatMessage[];
  task: TaskSummary | null;
  pending: string | null;
  projectName: string;
  onSubmit: () => void;
  onOpenCode: () => void;
  onDeployFocus: () => void;
  onCancel: () => void;
  onResolveApproval: (approvalId: string, decision: "approve" | "reject") => void;
  onOpenFile?: (path: string) => void;
}) {
  return (
    <section className="flex h-full min-h-0 w-full flex-col bg-[#0e0e13]">
      <div className="flex flex-wrap gap-1 border-b border-white/10 p-2">
        {(
          [
            ["rimvio_guide", "Rimvio Guide"],
            ["normal", "General"],
            ["debug", "Debug"],
            ["review", "Review"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setMode(value)}
            className={`rounded-full px-2.5 py-1 text-[10px] ${
              mode === value ? "bg-violet-500 text-white" : "bg-white/5 text-zinc-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-sm">
        {chat.length === 0 ? (
          <p className="text-xs text-zinc-500">Rimvio Guide Mode로 Action Standard에 맞춰 개발합니다.</p>
        ) : null}
        {chat.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={`rounded-xl px-3 py-2 text-xs leading-5 ${
              message.role === "user" ? "bg-white/5 text-zinc-200" : "bg-violet-500/10 text-violet-50"
            }`}
          >
            {message.text}
          </div>
        ))}
        {task ? (
          <div className="rounded-xl border border-white/10 bg-[#14141a] p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-zinc-300">
                작업 진행
                {task.harnessPhase && task.harnessPhase !== "idle" ? ` · ${harnessPhaseLabel(task.harnessPhase)}` : ""}
              </p>
              {task.status === "running" ? (
                <button type="button" onClick={onCancel} className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-200">
                  중단
                </button>
              ) : null}
            </div>
            <ul className="mt-2 space-y-1.5 text-[11px]">
              {task.executionPlan.map((step) => (
                <li key={step.id} className="flex gap-2">
                  <span
                    className={
                      step.status === "done"
                        ? "text-emerald-400"
                        : step.status === "failed"
                          ? "text-red-400"
                          : "text-zinc-500"
                    }
                  >
                    {step.status === "done" ? "✓" : step.status === "failed" ? "✗" : "·"}
                  </span>
                  <span>
                    <span className="text-zinc-200">{step.title}</span>
                    {step.detail ? <span className="block text-zinc-500">{step.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {[...task.createdFiles, ...task.modifiedFiles].filter((path, index, all) => all.indexOf(path) === index).length > 0 ? (
              <ul className="mt-2 space-y-1">
                {[...task.createdFiles, ...task.modifiedFiles]
                  .filter((path, index, all) => all.indexOf(path) === index)
                  .map((path) => (
                    <li key={path}>
                      <button
                        type="button"
                        onClick={() => onOpenFile?.(path)}
                        className="truncate text-left text-[10px] text-violet-200 hover:underline"
                      >
                        {path}
                      </button>
                    </li>
                  ))}
              </ul>
            ) : null}
            {task.terminalLog ? (
              <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-400">{task.terminalLog}</pre>
            ) : null}
            {task.harnessPhase ? (
              <p className="mt-2 text-[10px] text-zinc-400">
                Harness · {task.harnessPhase}
                {task.reasoning?.lastDecision ? ` · ${task.reasoning.lastDecision}` : ""}
              </p>
            ) : null}
            {task.reasoning?.selectedTools?.length ? (
              <p className="mt-1 text-[10px] text-zinc-500">도구 {task.reasoning.selectedTools.join(", ")}</p>
            ) : null}
            {task.toolExecutions?.length ? (
              <ul className="mt-2 max-h-28 space-y-1 overflow-auto text-[10px] text-zinc-400">
                {task.toolExecutions.slice(-6).map((row) => (
                  <li key={row.executionId}>
                    {row.status === "succeeded" ? "✓" : "✗"} {row.toolId} · {row.inputSummary.slice(0, 48)}
                    {row.evidenceRefs.length ? ` · evidence=${row.evidenceRefs.length}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            <SelfCorrectionCard task={task} busy={pending !== null} onResolveApproval={onResolveApproval} />
            {task.status === "failed" ? (
              <p className="mt-2 rounded-lg bg-red-500/10 p-2 text-[10px] text-red-200">{task.message}</p>
            ) : null}
            {task.status === "completed" && task.guideline?.passed ? (
              <div className="mt-3 rounded-lg bg-violet-500/15 p-2">
                <p className="text-[11px] font-medium text-violet-100">{projectName || "Action"} generated</p>
                <p className="mt-1 text-[10px] text-violet-200/70">
                  {task.verificationResults?.verified ? "Verification complete" : "Needs verification"}
                  {task.llmUsed ? " · LLM" : " · deterministic"}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <button type="button" onClick={onOpenCode} className="rounded-full bg-white/10 px-2 py-0.5 text-[10px]">
                    코드 확인
                  </button>
                  <button
                    type="button"
                    onClick={() => setUtterance("이 Action을 고도화해줘")}
                    className="rounded-full bg-white/10 px-2 py-0.5 text-[10px]"
                  >
                    고도화
                  </button>
                  <button
                    type="button"
                    onClick={onDeployFocus}
                    className="rounded-full bg-violet-500 px-2 py-0.5 text-[10px] text-white"
                  >
                    Hub 배포
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <form
        className="space-y-2 border-t border-white/10 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <div className="flex flex-wrap gap-1">
          <select
            value={modelFamily}
            onChange={(event) => {
              const next = event.target.value as ModelFamily;
              setModelFamily(next);
              setManualModel(models.find((row) => row.provider === next)?.id ?? "");
            }}
            className="rounded-full border border-white/10 bg-[#16161c] px-2 py-1 text-[10px]"
          >
            <option value="auto">Auto</option>
            <option value="openai">GPT</option>
            <option value="anthropic">Claude</option>
            <option value="gemini">Gemini</option>
            <option value="xai">Grok</option>
          </select>
          {modelFamily !== "auto" ? (
            <select
              value={manualModel}
              onChange={(event) => setManualModel(event.target.value)}
              className="rounded-full border border-white/10 bg-[#16161c] px-2 py-1 text-[10px]"
            >
              {models
                .filter((row) => row.provider === modelFamily)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.displayName}
                  </option>
                ))}
            </select>
          ) : null}
        </div>
        <textarea
          value={utterance}
          onChange={(event) => setUtterance(event.target.value)}
          rows={3}
          placeholder="추가로 요청하고 싶은 것이 있나요?"
          className="w-full resize-none rounded-xl border border-white/10 bg-[#16161c] px-3 py-2 text-xs outline-none"
        />
        <button
          type="submit"
          disabled={pending !== null}
          className="w-full rounded-full bg-violet-500 py-2 text-sm text-white disabled:opacity-40"
        >
          {pending === "agent" ? "Agent 루프 실행 중…" : "자율 개발 시작"}
        </button>
      </form>
    </section>
  );
}
