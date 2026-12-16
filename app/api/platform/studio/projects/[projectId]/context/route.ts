import { NextResponse } from "next/server";
import { getProject } from "@/lib/action-platform/studio";
import { applyStudioUserPatch, readStudioUserPatch, refreshStudioContext } from "@/lib/action-platform/studio-memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

function present(view: Awaited<ReturnType<typeof refreshStudioContext>>) {
  return {
    ok: true,
    rules: view.rules,
    memory: view.memory,
    mismatches: view.mismatches,
    conflicts: view.conflicts,
    brief: view.brief,
  };
}

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  try {
    return NextResponse.json(present(await refreshStudioContext(projectId)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "규칙을 불러오지 못했습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}

export async function PUT(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  const patch = readStudioUserPatch(body);
  if (!patch) return NextResponse.json({ ok: false, message: "사용자 규칙 형식이 아닙니다." }, { status: 400 });
  try {
    return NextResponse.json(present(await applyStudioUserPatch(projectId, patch)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "규칙을 저장하지 못했습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
