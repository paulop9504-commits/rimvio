import type { ReleasePackage, ReleasePackageListResponse } from "@/lib/hub-bridge/contracts/release-package";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { fetchHubApiDirect, fetchHubBridge } from "@/lib/hub-bridge/hub-http";

export async function listHubReleasePackagesServer(): Promise<readonly ReleasePackage[]> {
  const res = await fetchHubApiDirect<ReleasePackageListResponse>("/api/release-packages");
  if (!res.ok || !isHubBridgeOk(res.body)) return [];
  return res.body.data.packages ?? [];
}

export async function getHubReleasePackageServer(id: string): Promise<ReleasePackage | null> {
  const res = await fetchHubApiDirect<ReleasePackage>(
    `/api/release-packages/${encodeURIComponent(id)}`,
  );
  if (!res.ok || !isHubBridgeOk(res.body)) return null;
  return res.body.data;
}

export async function listHubReleasePackagesClient(): Promise<readonly ReleasePackage[]> {
  const res = await fetchHubBridge<ReleasePackageListResponse>("/api/hub-bridge/release-packages");
  if (!res.ok || !isHubBridgeOk(res.body)) return [];
  return res.body.data.packages ?? [];
}

export function filterPublishedCertifiedReleases(
  packages: readonly ReleasePackage[],
): readonly ReleasePackage[] {
  return packages.filter(
    (p) =>
      p.status === "published" &&
      Boolean(p.sourceTestExecutionId?.trim()) &&
      Boolean(p.capabilityId?.trim()),
  );
}
