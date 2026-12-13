import { NextResponse } from "next/server";
import { listHubReleasePackagesServer } from "@/lib/hub-bridge/release-packages";
import { mergeReleasePackagesIntoCapabilityIndex } from "@/lib/hub-bridge/merge-release-index";

export const runtime = "nodejs";

/** Server-side index merge (client should call merge after fetching list on browser). */
export async function POST() {
  const packages = await listHubReleasePackagesServer();
  const index = mergeReleasePackagesIntoCapabilityIndex(packages);
  return NextResponse.json({
    ok: true,
    data: {
      index,
      packageCount: packages.length,
    },
  });
}
