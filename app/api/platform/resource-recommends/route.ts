import { NextResponse } from "next/server";
import { listRecommends } from "@/lib/unified-resource/engage-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const resourceId = url.searchParams.get("resourceId") ?? undefined;
  const actorId = url.searchParams.get("actorId") ?? undefined;
  const recommends = await listRecommends({ resourceId, actorId });
  return NextResponse.json({
    ok: true,
    recommends,
    note: "impression tracking only — no checkout",
  });
}
