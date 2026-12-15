import { NextResponse } from "next/server";
import { runStudioFile } from "@/lib/action-platform/studio-file-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { path?: string };
  try {
    body = (await request.json()) as { path?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.path) {
    return NextResponse.json({ ok: false, message: "path가 필요합니다." }, { status: 400 });
  }
  try {
    const result = await runStudioFile(projectId, body.path);
    return NextResponse.json({ ok: result.status === "ok", ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "실행할 수 없습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
