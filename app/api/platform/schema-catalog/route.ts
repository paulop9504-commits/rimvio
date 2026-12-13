import { NextResponse } from "next/server";
import { searchSchemaCatalog } from "@/lib/data-pool/workspace/schema-mapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return NextResponse.json({ ok: true, fields: searchSchemaCatalog(q) });
}