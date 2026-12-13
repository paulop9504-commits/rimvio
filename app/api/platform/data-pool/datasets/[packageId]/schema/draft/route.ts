import { NextResponse } from "next/server";
import { saveDraftMapping } from "@/lib/data-pool/workspace/schema-mapper-pipeline";
import type { ColumnMappingRow } from "@/lib/data-pool/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function PUT(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as { draftRows?: ColumnMappingRow[]; actorId?: string };
    if (!body.draftRows) {
      return NextResponse.json({ ok: false, message: "draftRows required" }, { status: 400 });
    }
    const pkg = await saveDraftMapping(packageId, {
      draftRows: body.draftRows,
      actorId: body.actorId ?? "studio",
    });
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "save failed" },
      { status: 400 },
    );
  }
}