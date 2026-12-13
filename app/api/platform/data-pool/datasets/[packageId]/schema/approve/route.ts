import { NextResponse } from "next/server";
import { approveMapping } from "@/lib/data-pool/workspace/schema-mapper-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as { approved?: boolean; actorId?: string };
    if (!body.approved) {
      return NextResponse.json({ ok: false, message: "approval required" }, { status: 403 });
    }
    const pkg = await approveMapping(packageId, {
      approved: true,
      actorId: body.actorId ?? "studio",
    });
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "approve failed" },
      { status: 400 },
    );
  }
}