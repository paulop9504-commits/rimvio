import { NextResponse } from "next/server";
import { getOntology } from "@/lib/ontology-pool/store";
import { highlightForDelayAnalysis, traverseOntology } from "@/lib/ontology-pool/traverse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Studio / Agent dev — deterministic graph highlight (not LLM). */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const def = await getOntology(id);
  if (!def) return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });

  const body = (await request.json()) as { scenario?: string };
  if (body.scenario === "production_delay") {
    const highlight = highlightForDelayAnalysis(def);
    return NextResponse.json({
      ok: true,
      highlight,
      summary:
        "생산 지연 경로: 설비 → 이벤트 → 주문 (A설비 가동률·병목 후보). Data Pool · Formula는 Agent 런타임에서 이어짐.",
    });
  }

  const walked = traverseOntology(def, [def.entities[0]?.id ?? ""].filter(Boolean));
  return NextResponse.json({ ok: true, highlight: walked, summary: "기본 탐색 1-hop" });
}