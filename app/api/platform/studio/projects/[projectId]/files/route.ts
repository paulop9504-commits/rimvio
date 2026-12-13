import { NextResponse } from "next/server";
import { writeProjectFile } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function PUT(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { path?: string; contents?: string };
  try {
    body = (await request.json()) as { path?: string; contents?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.path || typeof body.contents !== "string") {
    return NextResponse.json({ ok: false, message: "path와 contents가 필요합니다." }, { status: 400 });
  }
  try {
    await writeProjectFile(projectId, body.path, body.contents);
  } catch (error) {
    const message = error instanceof Error ? error.message : "저장할 수 없습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
