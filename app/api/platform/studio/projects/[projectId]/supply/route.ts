import { NextResponse } from "next/server";
import { readStudioSupply, receiveStudioSupply } from "@/lib/action-platform/studio-supply-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const slots = await readStudioSupply(projectId);
  return NextResponse.json({ ok: true, slots });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { utterance?: string };
  try {
    body = (await request.json()) as { utterance?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  const utterance = body.utterance?.trim() ?? "";
  if (!utterance) return NextResponse.json({ ok: false, message: "내용이 없습니다." }, { status: 400 });
  try {
    const received = await receiveStudioSupply(projectId, utterance);
    const slots = await readStudioSupply(projectId);
    return NextResponse.json({ ok: true, ...received, slots });
  } catch (error) {
    const message = error instanceof Error ? error.message : "받지 못했습니다.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
