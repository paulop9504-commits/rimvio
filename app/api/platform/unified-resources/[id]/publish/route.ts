import { NextResponse } from "next/server";
import { getUnifiedResource } from "@/lib/unified-resource/store";
import { publishUnifiedResource } from "@/lib/unified-resource/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const existing = await getUnifiedResource(id);
  if (!existing) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { actorId?: string; approved?: boolean };
  if (body.approved !== true) {
    return NextResponse.json({ ok: false, message: "approved:true required" }, { status: 400 });
  }
  try {
    const resource = await publishUnifiedResource(existing, body.actorId ?? existing.creatorId);
    return NextResponse.json({ ok: true, resource });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "publish failed" },
      { status: 409 },
    );
  }
}
