import { NextResponse } from "next/server";
import { applyWorkflowControl } from "@/lib/resource-composition/workflow-control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    op?: string;
    workflowId?: string;
    confirmSideEffectRetry?: boolean;
    externalStateVerified?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json" }, { status: 400 });
  }
  const result = await applyWorkflowControl({
    op: body.op,
    workflowId: body.workflowId,
    confirmSideEffectRetry: body.confirmSideEffectRetry === true,
    externalStateVerified: body.externalStateVerified === true,
  });
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
