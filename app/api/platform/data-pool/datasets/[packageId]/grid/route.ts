import { NextResponse } from "next/server";
import { readGridPage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "50");
    const search = url.searchParams.get("search") ?? undefined;
    const sortColumn = url.searchParams.get("sortColumn") ?? undefined;
    const sortDir = (url.searchParams.get("sortDir") as "asc" | "desc" | null) ?? undefined;
    const grid = await readGridPage(packageId, { page, pageSize, search, sortColumn, sortDir });
    return NextResponse.json({ ok: true, grid });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "grid failed" },
      { status: 400 },
    );
  }
}