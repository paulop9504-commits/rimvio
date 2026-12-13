import { NextResponse } from "next/server";
import { creatorContributions } from "@/lib/action-platform/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    implemented: false,
    message: "수익 분배는 수수료·환불·부정 호출 정책이 정해진 뒤에 구현합니다. 지금은 검증된 호출 수만 기록합니다.",
    contributions: await creatorContributions(),
  });
}
