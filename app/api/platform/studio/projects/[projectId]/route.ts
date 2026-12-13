import { NextResponse } from "next/server";
import { deleteProject, getProject, latestRelease, listProjectFiles } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  return NextResponse.json({
    ok: true,
    project,
    files: await listProjectFiles(projectId),
    release: await latestRelease(projectId),
  });
}

export async function DELETE(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { confirm?: string } = {};
  try {
    body = (await request.json()) as { confirm?: string };
  } catch {
    body = {};
  }
  try {
    await deleteProject(projectId, body.confirm ?? "");
  } catch (error) {
    const message = error instanceof Error ? error.message : "삭제할 수 없습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
