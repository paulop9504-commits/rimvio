import { createServiceRoleClient } from "@/lib/supabase/admin";
import type { ActionManifest } from "@/lib/action-platform/types";
import type { UnifiedResourceRecord } from "@/lib/unified-resource/types";
import type { ResourcePassport } from "@/lib/resource-pools/types";
import type { HubResourceRow } from "@/lib/hub-resource-db/types";

export function hubPostgresAvailable(): boolean {
  return Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
      (process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim()),
  );
}

/** Dual-write. Never throws into product paths — files remain fallback. */
export async function syncUnifiedResourceToPostgres(record: UnifiedResourceRecord): Promise<{ ok: boolean; reason?: string }> {
  const client = createServiceRoleClient();
  if (!client) return { ok: false, reason: "supabase_unavailable" };
  const row = {
    file_key: record.resourceId,
    resource_type: record.resourceType,
    pool: record.publishedPoolRef?.pool ?? null,
    creator_id: record.creatorId,
    title: record.title,
    description: record.description,
    status: record.status,
    visibility: record.visibility,
    version: record.version,
    payload: record.payload as unknown as Record<string, unknown>,
    verification_status: record.validation?.status ?? null,
    purpose: `consume:${record.resourceType}`,
    published_at: record.status === "published" ? record.updatedAt : null,
    updated_at: record.updatedAt,
  };
  const { error } = await client.from("hub_resources").upsert(row, { onConflict: "file_key" });
  if (error) return { ok: false, reason: error.message };
  if (record.status === "published") {
    const { data } = await client.from("hub_resources").select("id").eq("file_key", record.resourceId).maybeSingle();
    const resourceId = (data as { id?: string } | null)?.id;
    if (resourceId) {
      await client.from("hub_resource_versions").upsert(
        { resource_id: resourceId, version: record.version, snapshot: record as unknown as Record<string, unknown> },
        { onConflict: "resource_id,version" },
      );
    }
  }
  return { ok: true };
}

export async function syncPassportToPostgres(passport: ResourcePassport): Promise<{ ok: boolean; reason?: string }> {
  const client = createServiceRoleClient();
  if (!client) return { ok: false, reason: "supabase_unavailable" };
  const { error } = await client.from("hub_resources").upsert(
    {
      file_key: `${passport.pool}:${passport.id}`,
      resource_type: passport.pool,
      pool: passport.pool,
      creator_id: passport.creatorId,
      title: passport.name,
      description: passport.description,
      status: passport.verificationStatus === "rejected" ? "archived" : "published",
      visibility: "public",
      version: passport.version,
      payload: { purpose: passport.purpose, category: passport.category },
      verification_status: passport.verificationStatus,
      purpose: passport.purpose,
      published_at: passport.updatedAt,
      updated_at: passport.updatedAt,
    },
    { onConflict: "file_key" },
  );
  if (error) return { ok: false, reason: error.message };
  return { ok: true };
}

export async function listHubResourcesFromPostgres(filter?: {
  resourceType?: string;
  status?: string;
  q?: string;
}): Promise<HubResourceRow[] | null> {
  const client = createServiceRoleClient();
  if (!client) return null;
  let query = client.from("hub_resources").select("*").limit(200);
  if (filter?.resourceType) query = query.eq("resource_type", filter.resourceType);
  if (filter?.status) query = query.eq("status", filter.status);
  if (filter?.q?.trim()) query = query.textSearch("search_tsv", filter.q.trim(), { type: "plain" });
  const { data, error } = await query;
  if (error) return null;
  return (data ?? []) as HubResourceRow[];
}

/**
 * Dual-write Action Manifest → hub_resources (type=action).
 * Never throws into product paths — files remain SSOT until Supabase is live.
 */
export async function syncActionManifestToPostgres(
  manifest: ActionManifest,
  deployment: "published" | "disabled" | "deleted" = "published",
): Promise<{ ok: boolean; reason?: string }> {
  if (!hubPostgresAvailable()) return { ok: false, reason: "supabase_unavailable" };
  const client = createServiceRoleClient();
  if (!client) return { ok: false, reason: "supabase_unavailable" };
  const status =
    deployment === "published" ? "published" : deployment === "disabled" ? "draft" : "archived";
  const now = new Date().toISOString();
  const { error } = await client.from("hub_resources").upsert(
    {
      file_key: manifest.id,
      resource_type: "action",
      pool: "action",
      creator_id: manifest.metadata.creatorId,
      title: manifest.name,
      description: manifest.description,
      status,
      visibility: "public",
      version: manifest.version,
      payload: {
        intent: manifest.intent,
        role: manifest.role ?? null,
        tags: manifest.tags,
        adapter: manifest.runtimeRequirements.adapter,
        inputSchema: manifest.inputSchema,
        outputSchema: manifest.outputSchema,
      },
      verification_status: "passed",
      purpose: `action:${manifest.intent}`,
      published_at: status === "published" ? now : null,
      updated_at: now,
    },
    { onConflict: "file_key" },
  );
  if (error) return { ok: false, reason: error.message };
  if (status === "published") {
    const { data } = await client.from("hub_resources").select("id").eq("file_key", manifest.id).maybeSingle();
    const resourceId = (data as { id?: string } | null)?.id;
    if (resourceId) {
      await client.from("hub_resource_versions").upsert(
        {
          resource_id: resourceId,
          version: manifest.version,
          snapshot: manifest as unknown as Record<string, unknown>,
        },
        { onConflict: "resource_id,version" },
      );
    }
  }
  return { ok: true };
}
