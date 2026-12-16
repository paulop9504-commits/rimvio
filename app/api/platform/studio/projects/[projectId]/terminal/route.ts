import { NextResponse } from "next/server";
import {
  listProjectProcesses,
  runFoundationCommand,
  stopProjectProcess,
} from "@/lib/action-platform/coding-agent/foundation";
import { detectStudioExecution } from "@/lib/action-platform/studio-execution";
import { getProject, listProjectFiles } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  const files = await listProjectFiles(projectId);
  return NextResponse.json({
    ok: true,
    cwd: "files",
    profile: detectStudioExecution(files),
    processes: listProjectProcesses(projectId),
  });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  let body: { action?: string; command?: string; processId?: string; approved?: boolean };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (body.action === "stop") {
    const stopped = stopProjectProcess(projectId, body.processId ?? "");
    return NextResponse.json({ ok: stopped.ok, message: stopped.message, processes: listProjectProcesses(projectId) }, {
      status: stopped.ok ? 200 : 404,
    });
  }
  if (body.action === "run" || body.action === "start") {
    const command = body.command?.trim() ?? "";
    const ran = await runFoundationCommand({
      projectId,
      taskId: "studio-terminal",
      command,
      approved: body.approved === true,
      wait: body.action === "start" ? false : true,
    });
    const status = ran.output.decision === "block" || ran.output.decision === "approve" ? 403 : ran.ok || body.action === "start" ? 200 : 400;
    return NextResponse.json(
      {
        ok: body.action === "start" ? ran.ok : ran.ok,
        message: ran.message,
        process: ran.output,
        processes: listProjectProcesses(projectId),
      },
      { status },
    );
  }
  return NextResponse.json({ ok: false, message: "알 수 없는 요청입니다." }, { status: 400 });
}
