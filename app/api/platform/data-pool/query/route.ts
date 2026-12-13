import { NextResponse } from "next/server";
import { queryFacts } from "@/lib/data-pool/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    entityId?: string;
    entityName?: string;
    metricIds?: string[];
    period?: string;
    asOf?: string;
    requireVerified?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  const result = await queryFacts({
    entityId: body.entityId,
    entityName: body.entityName,
    metricIds: body.metricIds,
    period: body.period,
    asOf: body.asOf,
    requireVerified: body.requireVerified !== false,
  });

  return NextResponse.json({
    ok: true,
    result,
    law: "verified canonical only — LLM must not invent missing facts",
  });
}
