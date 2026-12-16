import { NextResponse } from "next/server";
import { getProject } from "@/lib/action-platform/studio";
import { listTasksForProject } from "@/lib/action-platform/coding-agent";
import {
  enqueueCodingAgentTask,
  loadStudioJob,
  toStudioPollStatus,
} from "@/lib/action-platform/coding-agent/async-job";
import type { AgentMode } from "@/lib/action-platform/coding-agent";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Enqueue only — coding loop runs on the Studio job worker, not this request. */
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string }> };

function summarizeTask(task: Awaited<ReturnType<typeof listTasksForProject>>[number], pollStatus: string) {
  return {
    id: task.id,
    status: pollStatus,
    stage: task.stage,
    mode: task.mode,
    message: task.message,
    iteration: task.iteration,
    updatedAt: task.updatedAt,
    releaseId: task.releaseId,
    requirements: task.requirements,
    acceptanceCriteria: task.acceptanceCriteria,
    executionPlan: task.executionPlan,
    modifiedFiles: task.modifiedFiles,
    createdFiles: task.createdFiles,
    guideline: task.guideline,
    verificationResults: task.verificationResults,
    testResults: task.testResults,
    executionId: task.executionId,
    repairAttempts: task.repairAttempts.length,
    toolCalls: task.toolCalls.length,
    terminalLog: task.terminalLog,
    approvals: task.approvalRequests,
    modelMode: task.modelMode,
    selectedProvider: task.selectedProvider,
    selectedModel: task.selectedModel,
    modelSelectionReason: task.modelSelectionReason,
    llmUsed: task.llmUsed,
    browserSessionId: task.browserSessionId,
    harnessPhase: task.harnessPhase ?? null,
    reasoning: task.reasoning ?? null,
    selfCorrection: task.selfCorrection ?? null,
  };
}

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  const tasks = await listTasksForProject(projectId);
  const rows = await Promise.all(
    tasks.map(async (task) => {
      const job = await loadStudioJob(task.id);
      const pollStatus = job?.status ?? toStudioPollStatus(task.status);
      return summarizeTask(task, pollStatus);
    }),
  );
  return NextResponse.json({ ok: true, tasks: rows });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });

  let body: {
    utterance?: string;
    mode?: AgentMode;
    maxIterations?: number;
    modelMode?: ModelSelectionMode;
    provider?: LLMProviderId | null;
    model?: string | null;
    forceDeterministic?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.utterance?.trim()) {
    return NextResponse.json({ ok: false, message: "개발 요청이 비어 있습니다." }, { status: 400 });
  }

  try {
    const { task, job } = await enqueueCodingAgentTask({
      projectId,
      userRequest: body.utterance,
      mode: body.mode ?? "rimvio_guide",
      maxIterations: body.maxIterations,
      modelMode: body.modelMode ?? "auto",
      provider: body.provider,
      model: body.model,
      forceDeterministic: body.forceDeterministic === true,
    });
    // HTTP ends here — worker continues independently.
    return NextResponse.json({
      ok: true,
      enqueued: true,
      task: summarizeTask(task, job.status),
      job: {
        id: job.id,
        status: job.status,
        fenceToken: job.fenceToken,
        attempt: job.attempt,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Task를 enqueue하지 못했습니다.";
    const status = /supabase|service_unavailable|ECONN/i.test(message) ? 503 : 400;
    return NextResponse.json({ ok: false, message }, { status });
  }
}
