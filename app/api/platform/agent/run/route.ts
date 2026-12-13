import { NextResponse } from "next/server";
import { runProductAgent } from "@/lib/action-platform/agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    utterance?: string;
    actorId?: string;
    confirmDestructive?: boolean;
    dryRun?: boolean;
    allowRealShutdown?: boolean;
    includeLocalHub?: boolean;
    environment?: "saas" | "desktop" | "local_first";
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  const run = await runProductAgent(body.utterance ?? "", {
    actorId: body.actorId ?? "guest",
    confirmDestructive: body.confirmDestructive,
    dryRun: body.dryRun,
    allowRealShutdown: body.allowRealShutdown,
    includeLocalHub: body.includeLocalHub,
    environment: body.environment,
  });
  return NextResponse.json({ ok: run.status === "succeeded", run });
}
