/** Mirrors @rimvio/shared release-package — Main ↔ Hub wire contract. */

export type ReleasePackageId = string;

export type ReleasePackageStatus = "draft" | "testing" | "published" | "deprecated";

export type ReleaseTrustTier = "verified" | "community";

export type ReleasePackage = {
  readonly id: ReleasePackageId;
  readonly title: string;
  readonly description: string;
  readonly status: ReleasePackageStatus;
  readonly version: string;
  readonly domainId: string;
  readonly instructionId: string;
  readonly capabilityId: string;
  readonly sourceTestExecutionId?: string;
  readonly trustTier?: ReleaseTrustTier;
  readonly evidenceIds: readonly string[];
  readonly publisherIds: {
    readonly domainOwnerId: string;
    readonly instructionOwnerId: string;
    readonly capabilityOwnerId: string;
  };
  readonly publishedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** AI 작업 지침서 — @rimvio/shared AgentWorkDirective (optional until publish) */
  readonly agentWorkDirective?: unknown;
};

export type ReleasePackageListResponse = {
  readonly packages: readonly ReleasePackage[];
};
