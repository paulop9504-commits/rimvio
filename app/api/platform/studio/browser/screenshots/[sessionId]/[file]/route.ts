import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { platformRoot, safeSegment } from "@/lib/action-platform/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ sessionId: string; file: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { sessionId, file } = await params;
  if (!file.endsWith(".png") || file.includes("..") || file.includes("/") || file.includes("\\")) {
    return NextResponse.json({ ok: false, message: "invalid file" }, { status: 400 });
  }
  const filePath = path.join(platformRoot(), "browser", safeSegment(sessionId), file);
  try {
    const bytes = await readFile(filePath);
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ ok: false, message: "not found" }, { status: 404 });
  }
}
