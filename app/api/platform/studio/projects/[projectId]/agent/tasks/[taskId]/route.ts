import { NextResponse } from "next/server";
import { loadTask, listEvents } from "@/lib/action-platform/coding-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string; taskId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId, taskId } = await params;
  const task = await loadTask(taskId);
  if (!task || task.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
  }
  const events = await listEvents(taskId);
  return NextResponse.json({ ok: true, task, events });
}
