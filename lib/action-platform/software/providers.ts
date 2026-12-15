/**
 * Software discovery providers. Web search is not configured and must not invent candidates.
 */
import { CURATED_SOFTWARE_CATALOG } from "@/lib/action-platform/software/catalog";
import { discoverSoftwareCandidates } from "@/lib/action-platform/software/discover";
import { listSoftwareRegistry } from "@/lib/action-platform/software/registry";
import type { SoftwareCandidate, SoftwareManifest, SoftwareVerificationFacts } from "@/lib/action-platform/software/types";
import { verifySoftwareCandidate } from "@/lib/action-platform/software/verify";

export type SoftwareSearchQuery = {
  utterance: string;
  limit?: number;
};

export interface SoftwareDiscoveryProvider {
  id: string;
  search(query: SoftwareSearchQuery): Promise<SoftwareCandidate[]>;
  verifyCandidate(candidate: SoftwareManifest): Promise<SoftwareVerificationFacts>;
}

export const curatedCatalogProvider: SoftwareDiscoveryProvider = {
  id: "curated_catalog",
  async search(query) {
    const found = await discoverSoftwareCandidates(query.utterance, {
      includeRegistry: false,
      limit: query.limit ?? 5,
    });
    return found.candidates;
  },
  async verifyCandidate(candidate) {
    return verifySoftwareCandidate(candidate);
  },
};

export const localRegistryProvider: SoftwareDiscoveryProvider = {
  id: "local_software_registry",
  async search() {
    const rows = await listSoftwareRegistry();
    return rows.map((sw) => ({ ...sw, matchScore: 0, matchReasons: ["registry"] }));
  },
  async verifyCandidate(candidate) {
    return verifySoftwareCandidate(candidate);
  },
};

/** No web-search backend is wired. Never synthesize download URLs. */
export async function searchWebSoftware(): Promise<{
  available: false;
  candidates: [];
  reason: "web_search_provider_not_configured";
}> {
  return {
    available: false,
    candidates: [],
    reason: "web_search_provider_not_configured",
  };
}

export function listConfiguredSoftwareProviders(): string[] {
  return [curatedCatalogProvider.id, localRegistryProvider.id];
}

export function curatedManifests(): SoftwareManifest[] {
  return CURATED_SOFTWARE_CATALOG.map((row) => structuredClone(row));
}
