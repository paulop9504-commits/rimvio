import { NextResponse } from "next/server";
import { getUnifiedResource } from "@/lib/unified-resource/store";
import { runValidate } from "@/lib/unified-resource/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const existing = await getUnifiedResource(id);
  if (!existing) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  const resource = await runValidate(existing);
  return NextResponse.json({ ok: true, resource });
}
