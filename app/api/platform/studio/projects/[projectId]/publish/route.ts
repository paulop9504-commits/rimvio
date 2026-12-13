import { NextResponse } from "next/server";
import { publishProject } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { approvePublish?: boolean } = {};
  try {
    body = (await request.json()) as { approvePublish?: boolean };
  } catch {
    body = {};
  }
  try {
    const project = await publishProject(projectId, body.approvePublish === true);
    return NextResponse.json({ ok: true, project });
  } catch (error) {
    const message = error instanceof Error ? error.message : "배포할 수 없습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
