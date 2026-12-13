import { NextResponse } from "next/server";
import { validatePackage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const pkg = await validatePackage(packageId);
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "validate failed" },
      { status: 400 },
    );
  }
}