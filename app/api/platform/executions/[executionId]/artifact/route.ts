import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { artifactPath, readExecution } from "@/lib/action-platform/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ executionId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { executionId } = await params;
  const execution = await readExecution(executionId);
  if (!execution?.verified || !execution.artifactFileName) {
    return NextResponse.json({ ok: false, message: "검증된 파일이 없습니다." }, { status: 404 });
  }
  const bytes = await readFile(artifactPath(execution.id));
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${execution.artifactFileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
