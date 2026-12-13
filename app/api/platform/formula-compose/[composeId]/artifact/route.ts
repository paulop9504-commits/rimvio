import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { composeArtifactPath } from "@/lib/formula-pool/evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ composeId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { composeId } = await params;
  try {
    const bytes = await readFile(composeArtifactPath(composeId));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="rimvio-compare-${composeId}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ ok: false, message: "compose artifact not found" }, { status: 404 });
  }
}