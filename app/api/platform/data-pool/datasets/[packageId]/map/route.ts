import { NextResponse } from "next/server";
import { applyMapping, suggestColumnMapping } from "@/lib/data-pool/workspace/pipeline";
import { getPackage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { packageId } = await params;
  const pkg = await getPackage(packageId);
  if (!pkg?.parsed) return NextResponse.json({ ok: false, message: "not parsed" }, { status: 400 });
  const suggested = suggestColumnMapping(pkg.parsed.columns.map((col) => col.name));
  return NextResponse.json({ ok: true, suggested, current: pkg.columnMapping ?? {} });
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as { columnMapping?: Record<string, string> };
    if (!body.columnMapping) {
      return NextResponse.json({ ok: false, message: "columnMapping required" }, { status: 400 });
    }
    const pkg = await applyMapping(packageId, body.columnMapping);
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "map failed" },
      { status: 400 },
    );
  }
}