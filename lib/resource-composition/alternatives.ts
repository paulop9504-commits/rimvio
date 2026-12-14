import path from "node:path";
import { ensureDir, platformRoot, readJson, writeJson } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";
import { hubPostgresAvailable } from "@/lib/hub-resource-db/sync";
import type { RelationKind } from "@/lib/resource-composition/types";

export type ResourceRelation = {
  fromFileKey: string;
  toFileKey: string;
  kind: RelationKind;
};

function relationsPath(): string {
  return path.join(platformRoot(), "hub-resource-relations.json");
}

async function readFileRelations(): Promise<ResourceRelation[]> {
  const rows = await readJson<ResourceRelation[]>(relationsPath());
  return Array.isArray(rows) ? rows : [];
}

export async function putResourceRelation(rel: ResourceRelation): Promise<void> {
  const rows = await readFileRelations();
  const next = rows.filter(
    (r) => !(r.fromFileKey === rel.fromFileKey && r.toFileKey === rel.toFileKey && r.kind === rel.kind),
  );
  next.push(rel);
  await ensureDir(platformRoot());
  await writeJson(relationsPath(), next);

  if (!hubPostgresAvailable()) return;
  const client = createServiceRoleClient();
  if (!client) return;
  await client.from("hub_resource_relations").upsert(
    {
      from_file_key: rel.fromFileKey,
      to_file_key: rel.toFileKey,
      kind: rel.kind,
    },
    { onConflict: "from_file_key,to_file_key,kind" },
  );
}

export async function listResourceRelations(fromFileKey?: string): Promise<ResourceRelation[]> {
  if (hubPostgresAvailable()) {
    const client = createServiceRoleClient();
    if (client) {
      let q = client.from("hub_resource_relations").select("from_file_key,to_file_key,kind").limit(500);
      if (fromFileKey) q = q.eq("from_file_key", fromFileKey);
      const { data, error } = await q;
      if (!error && data) {
        return (data as Array<{ from_file_key: string; to_file_key: string; kind: RelationKind }>).map(
          (row) => ({
            fromFileKey: row.from_file_key,
            toFileKey: row.to_file_key,
            kind: row.kind,
          }),
        );
      }
    }
  }
  const rows = await readFileRelations();
  return fromFileKey ? rows.filter((r) => r.fromFileKey === fromFileKey) : rows;
}

/** Prefer alternative_to edges; never invent substitutes. */
export async function findAlternativeResourceIds(resourceId: string): Promise<string[]> {
  const rels = await listResourceRelations(resourceId);
  return rels.filter((r) => r.kind === "alternative_to").map((r) => r.toFileKey);
}
