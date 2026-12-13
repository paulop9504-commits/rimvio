import { NextResponse } from "next/server";
import { getOntology } from "@/lib/ontology-pool/store";
import { publishOntologyToHub } from "@/lib/ontology-pool/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = (await request.json()) as { approved?: boolean; actorId?: string };
    if (!body.approved) {
      return NextResponse.json({ ok: false, message: "approval required" }, { status: 403 });
    }
    const def = await getOntology(id);
    if (!def) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
    const published = await publishOntologyToHub(def, {
      approved: true,
      actorId: body.actorId ?? "guest",
    });
    return NextResponse.json({ ok: true, definition: published });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "publish failed" },
      { status: 400 },
    );
  }
}