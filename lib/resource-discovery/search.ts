import { listHubResourcesFromPostgres } from "@/lib/hub-resource-db/sync";
import { isPublicDiscoverable } from "@/lib/platform-security/visibility";
import { listUnifiedResources } from "@/lib/unified-resource/store";
import { listResources } from "@/lib/resource-pools/catalog";
import {
  classifyTypesFromUtterance,
  scoreCandidate,
  type DiscoveryCandidate,
  type ScoredHit,
} from "@/lib/resource-discovery/score";

export async function searchHubResources(utterance: string): Promise<{
  source: "postgres" | "files";
  hits: ScoredHit[];
}> {
  const types = classifyTypesFromUtterance(utterance);
  const fromPg = await listHubResourcesFromPostgres({
    status: "published",
    q: utterance.slice(0, 80),
  });

  let source: "postgres" | "files" = "files";
  let candidates: DiscoveryCandidate[] = [];

  if (fromPg && fromPg.length > 0) {
    source = "postgres";
    candidates = fromPg.map((row) => ({
      fileKey: row.file_key,
      title: row.title,
      description: row.description,
      resourceType: row.resource_type,
      status: row.status,
      visibility: row.visibility,
      version: row.version,
      verificationStatus: row.verification_status,
      purpose: row.purpose,
      updatedAt: row.updated_at,
    }));
  } else {
    const unified = await listUnifiedResources({ status: "published" });
    const passports = await listResources();
    candidates = [
      ...unified.map((row) => ({
        fileKey: row.resourceId,
        title: row.title,
        description: row.description,
        resourceType: row.resourceType,
        status: row.status,
        visibility: row.visibility,
        version: row.version,
        verificationStatus: row.validation?.status ?? null,
        purpose: null,
        updatedAt: row.updatedAt,
      })),
      ...passports.map((row) => ({
        fileKey: `${row.pool}:${row.id}`,
        title: row.name,
        description: row.description,
        resourceType: row.pool,
        status: "published",
        visibility: "public",
        version: row.version,
        verificationStatus: row.verificationStatus,
        purpose: row.purpose,
        updatedAt: row.updatedAt,
      })),
    ];
  }

  const wanted = new Set(types);
  const filtered = candidates.filter((row) => {
    // Mirror RLS: Discovery never surfaces private/draft rows to the Agent.
    if (!isPublicDiscoverable({ status: row.status, visibility: row.visibility })) {
      return false;
    }
    if (wanted.size === 0) return true;
    return wanted.has(row.resourceType as never);
  });

  const hits = filtered
    .map((row) => scoreCandidate(utterance, row))
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  return { source, hits };
}
