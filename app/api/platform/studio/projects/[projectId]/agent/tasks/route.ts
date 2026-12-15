import { NextResponse } from "next/server";
import { getProject } from "@/lib/action-platform/studio";
import { listTasksForProject, startCodingAgentTask } from "@/lib/action-platform/coding-agent";
import type { AgentMode } from "@/lib/action-platform/coding-agent";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  const tasks = await listTasksForProject(projectId);
  return NextResponse.json({
    ok: true,
    tasks: tasks.map((task) => ({
      id: task.id,
      status: task.status,
      stage: task.stage,
      mode: task.mode,
      message: task.message,
      iteration: task.iteration,
      updatedAt: task.updatedAt,
      releaseId: task.releaseId,
    })),
  });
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
    const task = await startCodingAgentTask({
      projectId,
      userRequest: body.utterance,
      mode: body.mode ?? "rimvio_guide",
      maxIterations: body.maxIterations,
      modelMode: body.modelMode ?? "auto",
      provider: body.provider,
      model: body.model,
    });
    return NextResponse.json({
      ok: task.status === "completed",
      task: {
        id: task.id,
        status: task.status,
        stage: task.stage,
        mode: task.mode,
        message: task.message,
        requirements: task.requirements,
        acceptanceCriteria: task.acceptanceCriteria,
        executionPlan: task.executionPlan,
        modifiedFiles: task.modifiedFiles,
        createdFiles: task.createdFiles,
        guideline: task.guideline,
        verificationResults: task.verificationResults,
        testResults: task.testResults,
        releaseId: task.releaseId,
        executionId: task.executionId,
        iteration: task.iteration,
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
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Task를 시작하지 못했습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
