import { NextResponse } from "next/server";
import { listPackages, uploadPackage } from "@/lib/data-pool/workspace/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ownerId = new URL(request.url).searchParams.get("ownerId") ?? undefined;
  const packages = await listPackages(ownerId);
  return NextResponse.json({ ok: true, packages });
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, message: "file required" }, { status: 400 });
    }
    const ownerId = String(form.get("ownerId") ?? "guest");
    const license = form.get("license") ? String(form.get("license")) : undefined;
    const sourceLabel = form.get("sourceLabel") ? String(form.get("sourceLabel")) : undefined;
    const bytes = Buffer.from(await file.arrayBuffer());
    const pkg = await uploadPackage({
      ownerId,
      fileName: file.name,
      contentType: file.type || "application/octet-stream",
      bytes,
      license,
      sourceLabel,
    });
    return NextResponse.json({ ok: true, package: pkg });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "upload failed" },
      { status: 500 },
    );
  }
}