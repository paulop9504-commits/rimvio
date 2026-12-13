import { NextResponse } from "next/server";
import type { ReleasePackage } from "@/lib/hub-bridge/contracts/release-package";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { fetchHubApiDirect } from "@/lib/hub-bridge/hub-http";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const res = await fetchHubApiDirect<ReleasePackage>(
    `/api/release-packages/${encodeURIComponent(id)}`,
  );
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, code: "hub_unreachable", message: res.message },
      { status: res.status >= 400 ? res.status : 502 },
    );
  }
  if (!isHubBridgeOk(res.body)) {
    return NextResponse.json(res.body, { status: res.status });
  }
  return NextResponse.json(res.body, { status: res.status });
}
