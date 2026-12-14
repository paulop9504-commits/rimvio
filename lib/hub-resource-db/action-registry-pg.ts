/**
 * Postgres Action Registry reads — SSOT when hubPostgresAvailable().
 * Never throws into product paths; callers fall back to files.
 */
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { hubPostgresAvailable } from "@/lib/hub-resource-db/sync";
import type { ActionManifest } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

function parseSnapshot(raw: unknown): ActionManifest | null {
  const parsed = validateActionManifest(raw);
  return parsed.ok ? parsed.manifest : null;
}

/** List published Action Manifests from hub_resource_versions snapshots. */
export async function listActionManifestsFromPostgres(): Promise<ActionManifest[] | null> {
  if (!hubPostgresAvailable()) return null;
  const client = createServiceRoleClient();
  if (!client) return null;
  try {
    const { data: resources, error } = await client
      .from("hub_resources")
      .select("id, file_key, version, status")
      .eq("resource_type", "action")
      .eq("status", "published")
      .limit(500);
    if (error || !resources) return null;

    const out: ActionManifest[] = [];
    for (const row of resources as Array<{ id: string; file_key: string; version: string }>) {
      const { data: ver } = await client
        .from("hub_resource_versions")
        .select("snapshot")
        .eq("resource_id", row.id)
        .eq("version", row.version)
        .maybeSingle();
      const snap = (ver as { snapshot?: unknown } | null)?.snapshot;
      const manifest = parseSnapshot(snap);
      if (manifest) out.push(manifest);
    }
    return out;
  } catch {
    return null;
  }
}

/** Get one Action Manifest by id from Postgres. */
export async function getActionManifestFromPostgres(id: string): Promise<ActionManifest | null> {
  if (!hubPostgresAvailable()) return null;
  const client = createServiceRoleClient();
  if (!client) return null;
  try {
    const { data: row, error } = await client
      .from("hub_resources")
      .select("id, version, status")
      .eq("file_key", id)
      .eq("resource_type", "action")
      .maybeSingle();
    if (error || !row) return null;
    const resource = row as { id: string; version: string; status: string };
    if (resource.status !== "published") return null;
    const { data: ver } = await client
      .from("hub_resource_versions")
      .select("snapshot")
      .eq("resource_id", resource.id)
      .eq("version", resource.version)
      .maybeSingle();
    return parseSnapshot((ver as { snapshot?: unknown } | null)?.snapshot);
  } catch {
    return null;
  }
}

/** True when PG Action registry reads are usable this process. */
export function postgresActionRegistryReadable(): boolean {
  return hubPostgresAvailable();
}
