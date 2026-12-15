import { NextResponse } from "next/server";
import { tickStudioJobWorker } from "@/lib/action-platform/coding-agent/async-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** One claim+execute tick — may run a full coding loop on this isolate. */
export const maxDuration = 300;

/**
 * Optional external/worker tick. In-process scheduleStudioJobWorker already
 * drains after enqueue; this route lets a separate Worker host claim work.
 */
export async function POST(request: Request) {
  let body: { projectId?: string; workerId?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  try {
    const result = await tickStudioJobWorker({
      projectId: body.projectId,
      workerId: body.workerId,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "tick failed";
    const status = /supabase|service_unavailable|ECONN/i.test(message) ? 503 : 500;
    return NextResponse.json({ ok: false, message }, { status });
  }
}
