import { NextResponse } from "next/server";
import { searchStudioProject } from "@/lib/action-platform/studio-quality";
import { getProject } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) {
    return NextResponse.json({ ok: false, message: "project not found" }, { status: 404 });
  }
  const q = new URL(request.url).searchParams.get("q") ?? "";
  const result = await searchStudioProject(projectId, q);
  return NextResponse.json({ ok: true, ...result });
}
