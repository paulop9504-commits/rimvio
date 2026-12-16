import { NextResponse } from "next/server";
import {
  approveCompositionRun,
  cancelCompositionRun,
  clarifyCompositionRun,
  loadCompositionRun,
} from "@/lib/action-platform/action-composition";
import { summarizeComposition } from "@/lib/action-platform/action-composition/summary";
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string; runId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId, runId } = await params;
  const run = await loadCompositionRun(runId);
  if (!run || run.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "조합 실행이 없습니다." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, run: summarizeComposition(run, await loadStudioJob(run.id)) });
}

/** Approval / clarification are explicit user actions — the worker never grants them. */
export async function POST(request: Request, { params }: Params) {
  const { projectId, runId } = await params;
  const existing = await loadCompositionRun(runId);
  if (!existing || existing.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "조합 실행이 없습니다." }, { status: 404 });
  }

  let body: { action?: string; answers?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  try {
    let run = existing;
    if (body.action === "approve") {
      run = (await approveCompositionRun({ runId, approvedBy: "studio-user" })) ?? existing;
    } else if (body.action === "clarify") {
      if (!body.answers?.trim()) {
        return NextResponse.json({ ok: false, message: "답변이 비어 있습니다." }, { status: 400 });
      }
      run = (await clarifyCompositionRun({ runId, answers: body.answers })) ?? existing;
    } else if (body.action === "cancel") {
      run = (await cancelCompositionRun(runId)) ?? existing;
    } else {
      return NextResponse.json({ ok: false, message: "unknown action" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, run: summarizeComposition(run, await loadStudioJob(run.id)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "composition control failed";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
