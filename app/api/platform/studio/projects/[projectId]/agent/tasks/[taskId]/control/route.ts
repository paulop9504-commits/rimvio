import { NextResponse } from "next/server";
import {
  cancelTask,
  loadTask,
  pauseTask,
  resolveApproval,
  resumeTask,
  restoreCheckpoint,
  switchTaskModel,
} from "@/lib/action-platform/coding-agent";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string; taskId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { projectId, taskId } = await params;
  let body: {
    action?: string;
    checkpointId?: string;
    approvalId?: string;
    modelMode?: ModelSelectionMode;
    provider?: LLMProviderId | null;
    model?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  try {
    if (body.action === "switch_model") {
      const task = await switchTaskModel(taskId, {
        modelMode: body.modelMode ?? "manual",
        provider: body.provider,
        model: body.model,
      });
      if (!task || task.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task });
    }
    if (body.action === "pause") {
      const task = await pauseTask(taskId);
      if (!task || task.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task });
    }
    if (body.action === "resume") {
      const task = await resumeTask(taskId);
      if (!task || task.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task });
    }
    if (body.action === "cancel") {
      const task = await cancelTask(taskId);
      if (!task || task.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task });
    }
    if (body.action === "approve_request" || body.action === "reject_request") {
      if (!body.approvalId) return NextResponse.json({ ok: false, message: "approvalId 필요" }, { status: 400 });
      const existing = await loadTask(taskId);
      if (!existing || existing.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      const task = await resolveApproval({
        taskId,
        approvalId: body.approvalId,
        decision: body.action === "approve_request" ? "approve" : "reject",
      });
      if (!task) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task: { ...task, approvals: task.approvalRequests } });
    }
    if (body.action === "restore_checkpoint") {
      if (!body.checkpointId) return NextResponse.json({ ok: false, message: "checkpointId 필요" }, { status: 400 });
      const task = await restoreCheckpoint(taskId, body.checkpointId);
      if (!task || task.projectId !== projectId) return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
      return NextResponse.json({ ok: true, task });
    }
    return NextResponse.json({ ok: false, message: "unknown action" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "control failed";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
