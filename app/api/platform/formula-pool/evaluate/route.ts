import { NextResponse } from "next/server";
import { evaluateFormula } from "@/lib/formula-pool/evaluate";
import { syncFormulaPassports } from "@/lib/formula-pool/sync-passports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    formulaId?: string;
    version?: string;
    entityId?: string;
    period?: string | null;
    asOf?: string;
    slotFactIds?: Record<string, string>;
    persist?: boolean;
    seed?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.formulaId || !body.entityId) {
    return NextResponse.json({ ok: false, message: "formulaId, entityId 필요" }, { status: 400 });
  }
  try {
    if (body.seed) await syncFormulaPassports();
    const result = await evaluateFormula({
      formulaId: body.formulaId,
      version: body.version,
      entityId: body.entityId,
      period: body.period,
      asOf: body.asOf,
      slotFactIds: body.slotFactIds,
      persist: body.persist,
    });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "evaluate failed" },
      { status: 400 },
    );
  }
}
