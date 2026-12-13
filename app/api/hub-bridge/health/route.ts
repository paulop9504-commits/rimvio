import { NextResponse } from "next/server";
import { resolveHubPublicOrigin, resolveHubServerOrigin } from "@/lib/hub-bridge/hub-origin";
import { listHubReleasePackagesServer } from "@/lib/hub-bridge/release-packages";
import { filterPublishedCertifiedReleases } from "@/lib/hub-bridge/release-packages";

export const runtime = "nodejs";

export async function GET() {
  const packages = await listHubReleasePackagesServer();
  const certified = filterPublishedCertifiedReleases(packages);

  let probeOk = false;
  try {
    const res = await fetch(`${resolveHubServerOrigin()}/api/release-packages`, {
      cache: "no-store",
    });
    probeOk = res.ok;
  } catch {
    probeOk = false;
  }

  return NextResponse.json({
    ok: true,
    data: {
      role: "main-bridge",
      hubPublicOrigin: resolveHubPublicOrigin(),
      hubServerOrigin: resolveHubServerOrigin(),
      hubReachable: probeOk,
      releasePackageCount: packages.length,
      certifiedPublishCount: certified.length,
      pipeline: "Test Lab → Publish → /api/release-packages → Main sync → Agent Run",
    },
  });
}
