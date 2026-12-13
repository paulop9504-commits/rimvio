import type { ReleasePackage } from "@/lib/hub-bridge/contracts/release-package";
import { buildHubWorkspaceDeepLink } from "@/lib/hub-bridge/hub-origin";
import { filterPublishedCertifiedReleases } from "@/lib/hub-bridge/release-packages";
import {
  type CapabilityIndexEntry,
  persistCapabilityIndex,
  readCapabilityIndex,
} from "@/lib/platform-sdk/capability-index";

export type MergeReleaseIndexResult = {
  readonly merged: number;
  readonly skipped: number;
  readonly releasePackageIds: readonly string[];
};

function releasePackageToIndexEntry(pkg: ReleasePackage): CapabilityIndexEntry {
  const publishedAtIso = pkg.publishedAt ?? new Date().toISOString();
  const routePath = buildHubWorkspaceDeepLink(pkg.id);
  return {
    capabilityId: pkg.capabilityId,
    platformId: pkg.domainId,
    platformName: pkg.title,
    marketCountry: "KR",
    inputSchema: `${pkg.capabilityId}.v1`,
    outputSchema: `${pkg.capabilityId}_result.v1`,
    approvalRequired: pkg.trustTier !== "verified",
    category: "hub-release",
    tags: ["hub-release", `release-package:${pkg.id}`],
    status: "PUBLISHED",
    publishedAtIso,
    routePath,
    keywords: [
      pkg.title,
      pkg.capabilityId,
      pkg.domainId,
      "게시",
      "certified",
      pkg.id,
    ].map((s) => s.toLowerCase()),
    ownerCreatorId: pkg.publisherIds.capabilityOwnerId,
    origin: "standalone",
    rimvioCertified: Boolean(pkg.sourceTestExecutionId),
    releasePackageId: pkg.id,
  };
}

export function mergeReleasePackagesIntoCapabilityIndex(
  packages: readonly ReleasePackage[],
): MergeReleaseIndexResult {
  const certified = filterPublishedCertifiedReleases(packages);
  if (certified.length === 0) {
    return { merged: 0, skipped: 0, releasePackageIds: [] };
  }

  const prior = readCapabilityIndex();
  const byKey = new Map(
    prior.map((e) => [`${e.platformId}:${e.capabilityId}:${e.releasePackageId ?? ""}`, e]),
  );

  let merged = 0;
  for (const pkg of certified) {
    const entry = releasePackageToIndexEntry(pkg);
    const key = `${entry.platformId}:${entry.capabilityId}:${entry.releasePackageId}`;
    byKey.set(key, entry);
    merged += 1;
  }

  const next = [...byKey.values()];
  persistCapabilityIndex(next);

  return {
    merged,
    skipped: packages.length - certified.length,
    releasePackageIds: certified.map((p) => p.id),
  };
}
