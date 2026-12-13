import type { ReleasePackage } from "@/lib/hub-bridge/contracts/release-package";
import type {
  ConnectedHub,
  FederatedCapabilityRef,
  RemoteHubScanResult,
} from "@/lib/hub/federation/types";
import { buildHubWorkspaceDeepLink } from "@/lib/hub-bridge/hub-origin";
import { filterPublishedCertifiedReleases } from "@/lib/hub-bridge/release-packages";

const HUB_AGENT_RUN_ENDPOINT = "/api/agent/run";

export function mapReleasePackageToFederatedCapability(
  hub: ConnectedHub,
  pkg: ReleasePackage,
): FederatedCapabilityRef {
  return {
    capabilityId: pkg.capabilityId,
    hubId: hub.hubId,
    hubLabel: hub.label,
    platformId: pkg.domainId,
    platformName: pkg.title,
    category: "hub-release",
    inputSchema: `${pkg.capabilityId}.v1`,
    outputSchema: `${pkg.capabilityId}_result.v1`,
    inputSchemaVersion: 1,
    outputSchemaVersion: 1,
    approvalRequired: pkg.trustTier !== "verified",
    keywords: [pkg.title, pkg.capabilityId, "certified"],
    health: pkg.sourceTestExecutionId ? "healthy" : "degraded",
    origin: "remote",
    executionEndpoint: HUB_AGENT_RUN_ENDPOINT,
    latencyMsP50: undefined,
  };
}

export function buildProductHubScanFromReleases(
  hub: ConnectedHub,
  packages: readonly ReleasePackage[],
): RemoteHubScanResult {
  const published = filterPublishedCertifiedReleases(packages);
  const capabilities = published.map((p) => mapReleasePackageToFederatedCapability(hub, p));
  const platformIds = [...new Set(published.map((p) => p.domainId))];
  const platforms = platformIds.map((platformId) => {
    const name = published.find((p) => p.domainId === platformId)?.title ?? platformId;
    const count = published.filter((p) => p.domainId === platformId).length;
    return {
      platformId,
      platformName: name,
      capabilityCount: count,
      workflowCount: 1,
      schemaCount: count,
    };
  });

  const healthMap = Object.fromEntries(
    capabilities.map((c) => [c.capabilityId, c.health]),
  );
  const healthyCount = capabilities.filter((c) => c.health === "healthy").length;

  return {
    hub: {
      ...hub,
      status: capabilities.length > 0 ? "healthy" : "degraded",
      lastScanAtIso: new Date().toISOString(),
      detailKo:
        capabilities.length > 0
          ? `게시 ${capabilities.length}건 · ${buildHubWorkspaceDeepLink("")}`
          : "게시된 릴리즈가 없습니다",
    },
    platforms,
    capabilities,
    workflows: [{ id: "wf.hub-certified", label: "Test Lab → Publish → Agent Run" }],
    schemas: capabilities.map((c) => ({ id: c.outputSchema, version: "v1" })),
    permissions: capabilities.map((c) => ({
      capabilityId: c.capabilityId,
      action: "invoke" as const,
      allowed: true,
    })),
    versions: capabilities.map((c) => ({
      capabilityId: c.capabilityId,
      schemaVersion: "v1",
    })),
    healthSummary: {
      overall: healthyCount > 0 ? "healthy" : capabilities.length > 0 ? "degraded" : "unknown",
      healthyCount,
      degradedCount: capabilities.length - healthyCount,
      offlineCount: 0,
      capabilityHealth: healthMap,
    },
    scannedAtIso: new Date().toISOString(),
  };
}

export function resolveReleasePackageIdForCapability(input: {
  readonly capabilityId: string;
  readonly platformId?: string | null;
  readonly packages: readonly ReleasePackage[];
}): string | null {
  const cap = input.capabilityId.trim();
  const platform = input.platformId?.trim();
  const matches = filterPublishedCertifiedReleases(input.packages).filter((p) => {
    if (p.capabilityId !== cap) return false;
    if (platform && p.domainId !== platform) return false;
    return true;
  });
  const pick = matches.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))[0];
  return pick?.id ?? null;
}
