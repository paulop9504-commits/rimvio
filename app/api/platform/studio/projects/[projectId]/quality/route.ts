import { NextResponse } from "next/server";
import { getStudioQualitySnapshot } from "@/lib/action-platform/studio-quality";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const snapshot = await getStudioQualitySnapshot(projectId);
  if (!snapshot) {
    return NextResponse.json({ ok: false, message: "project not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, snapshot });
}
