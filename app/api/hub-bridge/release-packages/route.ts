import { NextResponse } from "next/server";
import type { ReleasePackageListResponse } from "@/lib/hub-bridge/contracts/release-package";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { fetchHubApiDirect } from "@/lib/hub-bridge/hub-http";
import { resolveHubServerOrigin } from "@/lib/hub-bridge/hub-origin";

export const runtime = "nodejs";

export async function GET() {
  const res = await fetchHubApiDirect<ReleasePackageListResponse>("/api/release-packages");
  if (!res.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: "hub_unreachable",
        message: res.message,
        details: { hubOrigin: resolveHubServerOrigin() },
      },
      { status: res.status >= 400 ? res.status : 502 },
    );
  }
  if (!isHubBridgeOk(res.body)) {
    return NextResponse.json(res.body, { status: res.status });
  }
  return NextResponse.json(res.body, { status: res.status });
}
