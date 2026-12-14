import { NextResponse } from "next/server";
import { assertInquiryListScoped } from "@/lib/platform-security/actor-guard";
import { createInquiry, listInquiries } from "@/lib/unified-resource/engage-store";
import type { ResourceInquiryStatus } from "@/lib/unified-resource/engage-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const resourceId = url.searchParams.get("resourceId") ?? undefined;
  const inquirerId = url.searchParams.get("inquirerId") ?? undefined;
  const creatorId = url.searchParams.get("creatorId") ?? undefined;
  const status = url.searchParams.get("status") as ResourceInquiryStatus | null;
  const scope = assertInquiryListScoped({ resourceId, inquirerId, creatorId });
  if (!scope.ok) {
    return NextResponse.json(
      { ok: false, reason: scope.reason, message: "resourceId|inquirerId|creatorId required" },
      { status: 400 },
    );
  }
  const inquiries = await listInquiries({
    resourceId,
    inquirerId,
    creatorId,
    status: status ?? undefined,
  });
  return NextResponse.json({
    ok: true,
    inquiries,
    note: "recommend/inquire tracking only — no checkout",
  });
}

export async function POST(request: Request) {
  let body: {
    resourceId?: string;
    inquirerId?: string;
    message?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.resourceId) {
    return NextResponse.json({ ok: false, message: "resourceId required" }, { status: 400 });
  }
  const result = await createInquiry({
    resourceId: body.resourceId,
    inquirerId: body.inquirerId ?? "guest",
    message: body.message ?? "",
    source: "api",
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, reason: result.reason }, { status: 400 });
  }
  return NextResponse.json({ ok: true, inquiry: result.inquiry });
}
