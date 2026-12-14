import { NextResponse } from "next/server";
import { getOntology, putOntology } from "@/lib/ontology-pool/store";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const definition = await getOntology(id);
  if (!definition) {
    return NextResponse.json({ ok: false, message: "ontology not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, definition });
}

/** Persist Studio graph edits. Clears prior validation (must re-validate before publish). */
export async function PUT(request: Request, { params }: Params) {
  const { id } = await params;
  const existing = await getOntology(id);
  if (!existing) {
    return NextResponse.json({ ok: false, message: "ontology not found" }, { status: 404 });
  }

  let body: { definition?: OntologyDefinition };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "invalid json" }, { status: 400 });
  }

  const incoming = body.definition;
  if (!incoming || incoming.id !== id) {
    return NextResponse.json({ ok: false, message: "definition.id must match route" }, { status: 400 });
  }
  if (!Array.isArray(incoming.entities) || !Array.isArray(incoming.relations)) {
    return NextResponse.json({ ok: false, message: "entities/relations required" }, { status: 400 });
  }

  const next: OntologyDefinition = {
    ...existing,
    ...incoming,
    id: existing.id,
    version: existing.version,
    name: incoming.name?.trim() || existing.name,
    description: incoming.description ?? existing.description,
    purpose: incoming.purpose ?? existing.purpose,
    entities: incoming.entities,
    relations: incoming.relations,
    projectId: incoming.projectId ?? existing.projectId,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
    validation: undefined,
    publishedResourceId: existing.publishedResourceId,
  };

  await putOntology(next);
  return NextResponse.json({ ok: true, definition: next });
}
