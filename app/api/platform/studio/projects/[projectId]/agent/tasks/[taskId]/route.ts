import { NextResponse } from "next/server";
import { loadTask, listEvents } from "@/lib/action-platform/coding-agent";
import { loadStudioJob, toStudioPollStatus } from "@/lib/action-platform/coding-agent/async-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

type Params = { params: Promise<{ projectId: string; taskId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId, taskId } = await params;
  const task = await loadTask(taskId);
  if (!task || task.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "Task가 없습니다." }, { status: 404 });
  }
  const job = await loadStudioJob(taskId);
  const events = await listEvents(taskId);
  const pollStatus = job?.status ?? toStudioPollStatus(task.status);
  return NextResponse.json({
    ok: true,
    task: {
      ...task,
      status: pollStatus,
      approvals: task.approvalRequests,
    },
    job: job
      ? {
          id: job.id,
          status: job.status,
          workerId: job.workerId,
          fenceToken: job.fenceToken,
          leaseExpiresAt: job.leaseExpiresAt,
          attempt: job.attempt,
          progress: job.progress,
          error: job.error,
        }
      : null,
    events,
  });
}
