import { NextResponse } from "next/server";
import { deleteUnifiedResource, getUnifiedResource } from "@/lib/unified-resource/store";
import { saveConfigure } from "@/lib/unified-resource/pipeline";
import type { UnifiedResourceRecord } from "@/lib/unified-resource/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const resource = await getUnifiedResource(id);
  if (!resource) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true, resource });
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const existing = await getUnifiedResource(id);
  if (!existing) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  const patch = (await request.json()) as Partial<UnifiedResourceRecord>;
  const next: UnifiedResourceRecord = {
    ...existing,
    title: typeof patch.title === "string" ? patch.title : existing.title,
    description: typeof patch.description === "string" ? patch.description : existing.description,
    visibility: patch.visibility ?? existing.visibility,
    payload: patch.payload ?? existing.payload,
  };
  const saved = await saveConfigure(next);
  return NextResponse.json({ ok: true, resource: saved });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const result = await deleteUnifiedResource(id);
  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.reason }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
