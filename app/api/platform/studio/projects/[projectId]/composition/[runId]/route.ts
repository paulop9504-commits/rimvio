import { NextResponse } from "next/server";
import {
  approveCompositionRun,
  cancelCompositionRun,
  clarifyCompositionRun,
  loadCompositionRun,
} from "@/lib/action-platform/action-composition";
import { resolveNetworkActor } from "@/lib/action-platform/action-network/actor";
import { isNetworkError } from "@/lib/action-platform/action-network/errors";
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

  let body: { action?: string; answers?: string; expectedPricePlans?: Record<string, string | null> };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  try {
    let run = existing;
    if (body.action === "approve") {
      const actor = await resolveNetworkActor(request).catch(() => null);
      if (existing.network?.awaiting.length && !actor) {
        return NextResponse.json({ ok: false, code: "unauthenticated", message: "유료 Action 비용 승인은 로그인이 필요합니다." }, { status: 401 });
      }
      try {
        run = (await approveCompositionRun({ runId, approvedBy: actor?.userId ?? "studio-user", expectedPricePlans: body.expectedPricePlans })) ?? existing;
      } catch (error) {
        if (isNetworkError(error)) {
          const latest = (await loadCompositionRun(runId)) ?? existing;
          return NextResponse.json(
            { ok: false, code: error.code, message: error.message, run: summarizeComposition(latest, await loadStudioJob(latest.id)) },
            { status: error.status },
          );
        }
        throw error;
      }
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
