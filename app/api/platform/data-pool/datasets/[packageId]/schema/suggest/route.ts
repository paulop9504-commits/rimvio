import { NextResponse } from "next/server";
import { suggestMapping } from "@/lib/data-pool/workspace/schema-mapper-pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ packageId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const { packageId } = await params;
    const body = (await request.json()) as {
      mode?: "refresh_ai" | "remap_all";
      preserveManual?: boolean;
      actorId?: string;
    };
    const pkg = await suggestMapping(packageId, {
      mode: body.mode ?? "refresh_ai",
      preserveManual: body.preserveManual ?? true,
      actorId: body.actorId ?? "studio",
    });
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "suggest failed" },
      { status: 400 },
    );
  }
}