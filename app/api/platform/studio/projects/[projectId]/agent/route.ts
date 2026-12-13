import { NextResponse } from "next/server";
import { runCodingAgent } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { utterance?: string };
  try {
    body = (await request.json()) as { utterance?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.utterance?.trim()) {
    return NextResponse.json({ ok: false, message: "개발 요청이 비어 있습니다." }, { status: 400 });
  }
  try {
    const result = await runCodingAgent(projectId, body.utterance);
    return NextResponse.json({
      ok: result.status === "ready",
      result,
      note: "Delegates to coding-agent orchestrator (OBSERVE→…→VERIFY). Prefer POST .../agent/tasks for taskId + SSE.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Agent를 실행할 수 없습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
