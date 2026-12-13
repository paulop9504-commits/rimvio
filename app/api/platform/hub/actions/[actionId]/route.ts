import { NextResponse } from "next/server";
import { getAction } from "@/lib/action-platform/registry";
import { usageStats } from "@/lib/action-platform/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ actionId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { actionId } = await params;
  const action = await getAction(decodeURIComponent(actionId));
  if (!action) return NextResponse.json({ ok: false, message: "Action이 없습니다." }, { status: 404 });
  return NextResponse.json({
    ok: true,
    action,
    stats: await usageStats(action.id),
    rating: null,
    ratingNote: "실제 평점이 쌓이기 전에는 평점을 표시하지 않습니다.",
  });
}
