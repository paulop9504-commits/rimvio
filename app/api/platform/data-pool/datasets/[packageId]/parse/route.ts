import { NextResponse } from "next/server";
import { parsePackage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const pkg = await parsePackage(packageId);
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "parse failed" },
      { status: 400 },
    );
  }
}