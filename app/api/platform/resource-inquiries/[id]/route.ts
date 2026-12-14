import { NextResponse } from "next/server";
import { getInquiry, updateInquiryStatus } from "@/lib/unified-resource/engage-store";
import type { ResourceInquiryStatus } from "@/lib/unified-resource/engage-types";
import { INQUIRY_STATUSES } from "@/lib/unified-resource/engage-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const inquiry = await getInquiry(id);
  if (!inquiry) {
    return NextResponse.json({ ok: false, message: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, inquiry });
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  let body: { status?: ResourceInquiryStatus; actorId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.status || !INQUIRY_STATUSES.includes(body.status)) {
    return NextResponse.json(
      { ok: false, message: `status must be one of ${INQUIRY_STATUSES.join("|")}` },
      { status: 400 },
    );
  }
  const result = await updateInquiryStatus(id, body.status, body.actorId);
  if (!result.ok) {
    const code = result.reason === "not_found" ? 404 : result.reason === "forbidden" ? 403 : 400;
    return NextResponse.json({ ok: false, reason: result.reason }, { status: code });
  }
  return NextResponse.json({ ok: true, inquiry: result.inquiry });
}
