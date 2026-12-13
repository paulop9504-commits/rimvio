import { NextResponse } from "next/server";
import { getOntology, putOntology } from "@/lib/ontology-pool/store";
import { validateOntology } from "@/lib/ontology-pool/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  const { id } = await params;
  const def = await getOntology(id);
  if (!def) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  def.validation = validateOntology(def);
  def.updatedAt = new Date().toISOString();
  await putOntology(def);
  return NextResponse.json({ ok: true, definition: def });
}