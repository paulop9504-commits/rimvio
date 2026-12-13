import { NextResponse } from "next/server";
import { seedSamsungElectronicsDemo } from "@/lib/data-pool/seed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dev helper — loads fictional Samsung Q3 demo into DATA_POOL_ROOT. */
export async function POST() {
  if (process.env.NODE_ENV === "production" && process.env.DATA_POOL_ALLOW_SEED !== "1") {
    return NextResponse.json({ ok: false, message: "seed disabled in production" }, { status: 403 });
  }
  const seeded = await seedSamsungElectronicsDemo();
  return NextResponse.json({ ok: true, seeded });
}
