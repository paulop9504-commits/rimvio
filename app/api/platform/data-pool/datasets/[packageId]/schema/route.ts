import { NextResponse } from "next/server";
import { getPackage } from "@/lib/data-pool/workspace/pipeline";
import { STANDARD_SCHEMA_CATALOG } from "@/lib/data-pool/workspace/schema-catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { packageId } = await params;
  const pkg = await getPackage(packageId);
  if (!pkg) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  return NextResponse.json({
    ok: true,
    package: pkg,
    catalog: STANDARD_SCHEMA_CATALOG,
  });
}