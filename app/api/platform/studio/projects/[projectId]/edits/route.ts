import { NextResponse } from "next/server";
import { proposalConflict, proposeEdits } from "@/lib/action-platform/coding-agent/edit-proposal";
import { getProject, listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });

  let body: {
    action?: string;
    instruction?: string;
    path?: string;
    contents?: string;
    selection?: string;
    base?: string;
    proposed?: string;
    savedBase?: string;
    created?: boolean;
    currentDraft?: string | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  const files = await listProjectFiles(projectId);
  if (body.action === "propose") {
    const overlaid = files.map((file) =>
      file.path === body.path && typeof body.contents === "string" ? { path: file.path, contents: body.contents } : file,
    );
    if (body.path && typeof body.contents === "string" && !overlaid.some((file) => file.path === body.path)) {
      overlaid.push({ path: body.path, contents: body.contents });
    }
    const result = proposeEdits({
      instruction: body.instruction ?? "",
      files: overlaid,
      path: body.path,
      selection: body.selection,
    });
    if (!result.ok) return NextResponse.json({ ok: false, message: result.message }, { status: 400 });
    return NextResponse.json({
      ok: true,
      proposals: result.proposals.map((proposal) => ({
        ...proposal,
        savedBase: files.find((file) => file.path === proposal.path)?.contents ?? "",
      })),
    });
  }

  if (body.action === "apply") {
    if (!body.path || typeof body.base !== "string" || typeof body.proposed !== "string" || typeof body.savedBase !== "string") {
      return NextResponse.json({ ok: false, message: "적용할 제안이 없습니다." }, { status: 400 });
    }
    const disk = files.find((file) => file.path === body.path)?.contents ?? null;
    const conflict = proposalConflict({
      created: Boolean(body.created),
      base: body.base,
      currentDraft: body.currentDraft === undefined ? body.base : body.currentDraft,
      disk,
      savedBase: body.savedBase,
    });
    if (conflict) return NextResponse.json({ ok: false, message: conflict }, { status: 409 });
    try {
      await writeProjectFile(projectId, body.path, body.proposed);
    } catch (error) {
      const message = error instanceof Error ? error.message : "적용하지 못했습니다.";
      return NextResponse.json({ ok: false, message }, { status: 400 });
    }
    return NextResponse.json({ ok: true, path: body.path });
  }

  return NextResponse.json({ ok: false, message: "알 수 없는 요청입니다." }, { status: 400 });
}
