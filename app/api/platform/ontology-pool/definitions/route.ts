import { NextResponse } from "next/server";
import { listOntologies } from "@/lib/ontology-pool/store";
import { syncOntologyPassports } from "@/lib/ontology-pool";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const seed = new URL(request.url).searchParams.get("seed") === "1";
  if (seed) await syncOntologyPassports();
  const definitions = await listOntologies();
  return NextResponse.json({ ok: true, definitions });
}