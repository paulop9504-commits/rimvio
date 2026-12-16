import { NextResponse } from "next/server";
import { resolveNetworkActor } from "@/lib/action-platform/action-network/actor";
import { getProject } from "@/lib/action-platform/studio";
import {
  enqueueComposition,
  listCompositionRunsForProject,
} from "@/lib/action-platform/action-composition";
import { summarizeComposition } from "@/lib/action-platform/action-composition/summary";
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Enqueue only — planning and execution run on the Studio job worker. */
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  const runs = await listCompositionRunsForProject(projectId);
  const rows = await Promise.all(runs.map(async (run) => summarizeComposition(run, await loadStudioJob(run.id))));
  return NextResponse.json({ ok: true, runs: rows });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });

  let body: { goal?: string; execute?: boolean; allowActionIds?: string[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.goal?.trim()) {
    return NextResponse.json({ ok: false, message: "목표가 비어 있습니다." }, { status: 400 });
  }

  try {
    const actor = await resolveNetworkActor(request).catch(() => null);
    const { run, job } = await enqueueComposition({
      projectId,
      userId: actor?.userId ?? null,
      goal: body.goal,
      execute: body.execute !== false,
      allowActionIds: Array.isArray(body.allowActionIds) ? body.allowActionIds.filter((id) => typeof id === "string") : undefined,
    });
    return NextResponse.json({ ok: true, enqueued: true, run: summarizeComposition(run, job) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "조합을 enqueue하지 못했습니다.";
    const status = /supabase|service_unavailable|ECONN/i.test(message) ? 503 : 400;
    return NextResponse.json({ ok: false, message }, { status });
  }
}
