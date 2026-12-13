import { NextResponse } from "next/server";
import { publishPackage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as {
      approved?: boolean;
      actorId?: string;
      visibility?: "private" | "shared" | "public";
    };
    if (!body.approved) {
      return NextResponse.json({ ok: false, message: "explicit approval required" }, { status: 403 });
    }
    const visibility = body.visibility ?? "private";
    if (visibility === "public" && !body.approved) {
      return NextResponse.json({ ok: false, message: "public publish needs approval" }, { status: 403 });
    }
    const pkg = await publishPackage(packageId, {
      approved: true,
      actorId: body.actorId ?? "guest",
      visibility,
    });
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "publish failed" },
      { status: 400 },
    );
  }
}