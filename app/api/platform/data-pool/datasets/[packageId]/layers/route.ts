import { NextResponse } from "next/server";
import { projectPackageLayers, verifyOriginalIntegrity } from "@/lib/data-pool/layers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

/** Original vs Structured vs Canonical projection — Agent must not treat Original as truth. */
export async function GET(_request: Request, { params }: Params) {
  const { packageId } = await params;
  const layers = await projectPackageLayers(packageId);
  if (!layers) {
    return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  }
  const integrity = await verifyOriginalIntegrity(packageId);
  return NextResponse.json({
    ok: true,
    layers,
    integrity,
  });
}
