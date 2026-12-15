import { createEmptyTask, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import { buildInitialPlan } from "@/lib/action-platform/coding-agent/planning";
import type { AgentMode, AgentTask } from "@/lib/action-platform/coding-agent/types";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm/types";
import { saveStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";
import { scheduleStudioJobWorker } from "@/lib/action-platform/coding-agent/async-job/worker";

export type EnqueueCodingAgentInput = {
  projectId: string;
  userRequest: string;
  mode?: AgentMode;
  maxIterations?: number;
  modelMode?: ModelSelectionMode;
  provider?: LLMProviderId | null;
  model?: string | null;
  audience?: "studio" | "product";
  forceDeterministic?: boolean;
  userId?: string | null;
  /** When false, caller must tick the worker (tests). Default true. */
  kickWorker?: boolean;
};

/**
 * Enqueue only — does NOT run the coding loop.
 * HTTP handlers must return after this.
 */
export async function enqueueCodingAgentTask(input: EnqueueCodingAgentInput): Promise<{
  task: AgentTask;
  job: StudioJobRecord;
}> {
  if (input.audience === "product") {
    throw new Error("메인 에이전트는 Studio 코딩을 실행하지 않습니다.");
  }
  const task = await createEmptyTask(input);
  task.status = "queued";
  task.executionPlan = buildInitialPlan(task.mode);
  task.modelMode = input.modelMode ?? "auto";
  task.selectedProvider = input.provider ?? null;
  task.selectedModel = input.model ?? null;
  task.message = "queued";
  await saveTask(task);

  const now = new Date().toISOString();
  const job: StudioJobRecord = {
    id: task.id,
    projectId: task.projectId,
    userId: input.userId ?? null,
    status: "queued",
    taskId: task.id,
    workerId: null,
    fenceToken: 0,
    leaseExpiresAt: null,
    attempt: 0,
    maxAttempts: 3,
    payload: {
      userRequest: task.userRequest,
      mode: task.mode,
      maxIterations: task.maxIterations,
      modelMode: task.modelMode,
      provider: task.selectedProvider,
      model: task.selectedModel,
      forceDeterministic: input.forceDeterministic ?? false,
    },
    progress: { stage: task.stage, message: task.message, iteration: 0 },
    error: null,
    createdAt: now,
    updatedAt: now,
    claimedAt: null,
    completedAt: null,
  };
  await saveStudioJob(job);

  if (input.kickWorker !== false) {
    scheduleStudioJobWorker({ projectId: task.projectId });
  }

  return { task, job };
}
