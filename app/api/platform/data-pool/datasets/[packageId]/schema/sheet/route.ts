import { NextResponse } from "next/server";
import { switchSheet } from "@/lib/data-pool/workspace/schema-mapper-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as { sheetName?: string };
    if (!body.sheetName) {
      return NextResponse.json({ ok: false, message: "sheetName required" }, { status: 400 });
    }
    const pkg = await switchSheet(packageId, body.sheetName);
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "sheet switch failed" },
      { status: 400 },
    );
  }
}