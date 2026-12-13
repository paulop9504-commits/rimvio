import { NextResponse } from "next/server";
import { searchHubResources } from "@/lib/resource-discovery/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  if (q.trim().length < 2) {
    return NextResponse.json({ ok: false, message: "q required" }, { status: 400 });
  }
  const result = await searchHubResources(q);
  return NextResponse.json({
    ok: true,
    source: result.source,
    hits: result.hits,
    note: "vector similarity alone never executes — executable flag required",
  });
}
