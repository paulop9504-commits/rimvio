import { NextResponse } from "next/server";
import { runProductAgentTurn } from "@/lib/action-platform/agent-thread";
import { ensureDesktopPaintHandler } from "@/lib/action-platform/hub-packages/desktop-paint-draw";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    utterance?: string;
    threadId?: string;
    repeatLast?: boolean;
    actorId?: string;
    confirmDestructive?: boolean;
    dryRun?: boolean;
    allowRealShutdown?: boolean;
    allowRealDesktop?: boolean;
    allowRealFiles?: boolean;
    allowRealInstall?: boolean;
    confirmSoftwareInstall?: boolean;
    includeLocalHub?: boolean;
    environment?: "saas" | "desktop" | "local_first";
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  await ensureDesktopPaintHandler();
  const turn = await runProductAgentTurn({
    utterance: body.utterance ?? "",
    threadId: body.threadId,
    repeatLast: body.repeatLast === true,
    actorId: body.actorId ?? "guest",
    options: {
      actorId: body.actorId ?? "guest",
      confirmDestructive: body.confirmDestructive,
      dryRun: body.dryRun,
      allowRealShutdown: body.allowRealShutdown,
      allowRealDesktop: body.allowRealDesktop,
      allowRealFiles: body.allowRealFiles ?? body.allowRealDesktop,
      allowRealInstall: body.allowRealInstall,
      confirmSoftwareInstall: body.confirmSoftwareInstall,
      includeLocalHub: body.includeLocalHub,
      environment: body.environment,
    },
  });
  const run = turn.run;
  const contract = run.desktopContract;
  return NextResponse.json({
    ok: run.status === "succeeded" && contract?.operationStatus !== "failed",
    threadId: turn.thread.id,
    continued: turn.continued,
    follow: turn.follow,
    run,
    honesty: {
      executionMode: run.executionMode,
      dataMode: run.dataMode,
      dryRun: run.dryRun,
      osActionRuntime: run.osActionRuntime,
      executionStatus: run.executionStatus ?? run.status,
      verificationStatus: run.verificationStatus,
      evidence: run.evidenceIds,
      limitations: run.limitations,
    },
    /** Phase 2.1 Desktop execution contract */
    contract,
  });
}
