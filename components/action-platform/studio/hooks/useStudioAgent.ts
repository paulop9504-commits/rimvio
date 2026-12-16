"use client";

import { useCallback, useState } from "react";
import type {
  AgentMode,
  ChatMessage,
  ModelFamily,
  TaskSummary,
} from "@/components/action-platform/studio/types/studio-ui";

export function useStudioAgent(projectId: string) {
  const [mode, setMode] = useState<AgentMode>("rimvio_guide");
  const [modelFamily, setModelFamily] = useState<ModelFamily>("auto");
  const [manualModel, setManualModel] = useState("");
  const [models, setModels] = useState<Array<{ id: string; provider: string; displayName: string }>>([]);
  const [utterance, setUtterance] = useState(
    "쿠팡에서 갤럭시 S26 가격을 검색하고 최저가를 분석하는 Action을 만들어줘.",
  );
  const [task, setTask] = useState<TaskSummary | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [log, setLog] = useState("Ready.");
  const [pending, setPending] = useState<string | null>(null);

  const loadModels = useCallback(async () => {
    try {
      const response = await fetch("/api/platform/llm/providers");
      const body = (await response.json()) as {
        providers?: Array<{ id: string; models: Array<{ id: string; displayName: string }> }>;
      };
      setModels(
        body.providers?.flatMap((provider) =>
          provider.models.map((model) => ({
            id: model.id,
            provider: provider.id,
            displayName: model.displayName,
          })),
        ) ?? [],
      );
    } catch {
      /* optional */
    }
  }, []);

  const pollTask = useCallback(
    async (taskId: string): Promise<TaskSummary> => {
      const terminal = new Set(["completed", "failed", "cancelled", "awaiting_approval"]);
      const started = Date.now();
      while (Date.now() - started < 180_000) {
        const response = await fetch(`/api/platform/studio/projects/${projectId}/agent/tasks/${taskId}`);
        const body = (await response.json()) as { task?: TaskSummary; message?: string };
        if (!body.task) throw new Error(body.message ?? "Task 조회 실패");
        setTask(body.task);
        setLog(
          [
            `status=${body.task.status}`,
            body.task.modelSelectionReason ?? "",
            body.task.message,
          ]
            .filter(Boolean)
            .join("\n"),
        );
        if (terminal.has(String(body.task.status))) return body.task;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error("작업 대기 시간이 초과되었습니다.");
    },
    [projectId],
  );

  const runAgent = useCallback(async () => {
    setPending("agent");
    setChat((prev) => [...prev, { role: "user", text: utterance }]);
    try {
      const modelMode = modelFamily === "auto" ? "auto" : "manual";
      const provider = modelFamily === "auto" ? null : modelFamily;
      const model =
        modelFamily === "auto"
          ? null
          : manualModel || models.find((row) => row.provider === modelFamily)?.id || null;
      const response = await fetch(`/api/platform/studio/projects/${projectId}/agent/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utterance, mode, modelMode, provider, model }),
      });
      const body = (await response.json()) as {
        task?: TaskSummary;
        enqueued?: boolean;
        message?: string;
      };
      if (!body.task) throw new Error(body.message ?? "Task enqueue 실패");
      setTask(body.task);
      setLog(`queued · polling ${body.task.id}`);
      const finished = await pollTask(body.task.id);
      const lines = [
        finished.harnessPhase ? `단계 ${finished.harnessPhase}` : "",
        finished.modelSelectionReason ?? "",
        `llm=${finished.llmUsed ? "yes" : "no"} ${finished.selectedProvider ?? "-"}/${finished.selectedModel ?? "-"}`,
        ...finished.executionPlan.map(
          (step) =>
            `${step.status === "done" ? "✓" : step.status === "failed" ? "✗" : "·"} ${step.title}${
              step.detail ? ` — ${step.detail}` : ""
            }`,
        ),
        finished.terminalLog ?? "",
        finished.message,
      ].filter(Boolean);
      setLog(lines.join("\n"));
      setChat((prev) => [...prev, { role: "assistant", text: finished.message }]);
      return finished;
    } finally {
      setPending(null);
    }
  }, [projectId, utterance, mode, modelFamily, manualModel, models, pollTask]);

  const runFile = useCallback(async (filePath: string) => {
    setPending("run");
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/files/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: filePath }),
      });
      const body = (await response.json()) as {
        command?: string | null;
        stdout?: string;
        stderr?: string;
        message?: string;
      };
      if (!response.ok) throw new Error(body.message ?? "실행할 수 없습니다.");
      setLog([body.command, body.stdout, body.stderr, body.message].filter(Boolean).join("\n"));
      return body;
    } finally {
      setPending(null);
    }
  }, [projectId]);

  const cancel = useCallback(async () => {
    if (!task?.id) return;
    const response = await fetch(`/api/platform/studio/projects/${projectId}/agent/tasks/${task.id}/control`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "cancel" }),
    });
    const body = (await response.json()) as { task?: TaskSummary; message?: string };
    if (!response.ok || !body.task) throw new Error(body.message ?? "중단할 수 없습니다.");
    setTask(body.task);
    setLog("작업을 중단했습니다.");
  }, [projectId, task?.id]);

  const resolveApproval = useCallback(
    async (approvalId: string, decision: "approve" | "reject") => {
      if (!task?.id) return;
      setPending("approval");
      try {
        const response = await fetch(`/api/platform/studio/projects/${projectId}/agent/tasks/${task.id}/control`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: decision === "approve" ? "approve_request" : "reject_request", approvalId }),
        });
        const body = (await response.json()) as { task?: TaskSummary; message?: string };
        if (!response.ok || !body.task) throw new Error(body.message ?? "승인 결정을 반영하지 못했습니다.");
        setTask(body.task);
        setLog(decision === "approve" ? "승인했습니다. 작업을 이어갑니다." : "거부했습니다. 작업을 이어갑니다.");
        await pollTask(task.id);
      } finally {
        setPending(null);
      }
    },
    [projectId, task?.id, pollTask],
  );

  const runTest = useCallback(async () => {
    setPending("test");
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/test`, { method: "POST" });
      const body = (await response.json()) as {
        guideline?: { passed: boolean; issues: string[] };
        execution?: {
          verified: boolean;
          logs: string[];
          checks: Array<{ rule: string; passed: boolean; detail: string }>;
          output?: Record<string, unknown>;
        } | null;
        message?: string;
      };
      if (!response.ok) throw new Error(body.message ?? "테스트 실패");
      const lines = [
        body.guideline?.passed ? "✓ guideline 통과" : `✗ guideline: ${body.guideline?.issues.join("; ")}`,
        ...(body.execution?.logs ?? []),
        ...(body.execution?.checks.map((check) => `${check.passed ? "✓" : "✗"} ${check.rule} ${check.detail}`) ?? []),
        body.execution?.verified ? "Verification succeeded" : "Verification failed",
      ];
      setLog(lines.join("\n"));
      setTask((prev) =>
        prev
          ? {
              ...prev,
              guideline: body.guideline ?? prev.guideline,
              verificationResults: body.execution
                ? {
                    verified: body.execution.verified,
                    checks: body.execution.checks,
                    output: body.execution.output,
                  }
                : prev.verificationResults,
            }
          : prev,
      );
      return body;
    } finally {
      setPending(null);
    }
  }, [projectId]);

  const publish = useCallback(
    async (approvePublish: boolean, releaseNotes: string) => {
      setPending("publish");
      try {
        const response = await fetch(`/api/platform/studio/projects/${projectId}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approvePublish }),
        });
        const body = (await response.json()) as { message?: string; project?: { publishedVersion: string } };
        if (!response.ok) throw new Error(body.message ?? "배포 실패");
        setLog(`Hub 배포 완료 v${body.project?.publishedVersion}\nRelease notes: ${releaseNotes}`);
        return body;
      } finally {
        setPending(null);
      }
    },
    [projectId],
  );

  return {
    mode,
    setMode,
    modelFamily,
    setModelFamily,
    manualModel,
    setManualModel,
    models,
    loadModels,
    utterance,
    setUtterance,
    task,
    setTask,
    chat,
    log,
    setLog,
    pending,
    runAgent,
    runFile,
    runTest,
    cancel,
    resolveApproval,
    publish,
  };
}
