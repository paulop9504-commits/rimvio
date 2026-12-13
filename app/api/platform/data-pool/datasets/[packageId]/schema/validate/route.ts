import { NextResponse } from "next/server";
import { runSchemaValidation } from "@/lib/data-pool/workspace/schema-mapper-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const pkg = await runSchemaValidation(packageId);
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "validate failed" },
      { status: 400 },
    );
  }
}