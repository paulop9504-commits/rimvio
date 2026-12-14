import { NextResponse } from "next/server";
import { assertActorOwns } from "@/lib/platform-security/actor-guard";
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
  const actorId = body.actorId?.trim();
  if (!actorId) {
    return NextResponse.json({ ok: false, message: "actorId required" }, { status: 400 });
  }
  const ownership = assertActorOwns({ actorId, ownerId: existing.creatorId, allowSystem: true });
  if (!ownership.ok) {
    return NextResponse.json({ ok: false, reason: ownership.reason }, { status: 403 });
  }
  try {
    const resource = await publishUnifiedResource(existing, actorId);
    return NextResponse.json({ ok: true, resource });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "publish failed" },
      { status: 409 },
    );
  }
}
