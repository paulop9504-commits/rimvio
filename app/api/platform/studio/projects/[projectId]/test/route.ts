import { NextResponse } from "next/server";
import { inspectProject } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const inspection = await inspectProject(projectId);
  return NextResponse.json({ ok: inspection.execution?.verified === true, ...inspection });
}
