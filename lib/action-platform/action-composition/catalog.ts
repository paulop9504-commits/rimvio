import type { CompositionCatalogEntry } from "@/lib/action-platform/action-composition/engine";
import { listGovernanceForAction } from "@/lib/action-platform/action-trust/store";
import { listExecutableActions } from "@/lib/action-platform/registry";
import type { ActionManifest } from "@/lib/action-platform/types";

function propertyKeys(schema: unknown): string[] {
  const props = (schema as { properties?: Record<string, unknown> } | null)?.properties;
  return props ? Object.keys(props) : [];
}

/** Capability slugs derived from the manifest itself — nothing invented. */
export function capabilitiesFromManifest(manifest: ActionManifest): string[] {
  const caps = new Set<string>();
  for (const tag of manifest.tags) caps.add(tag.toLowerCase());
  if (manifest.category) caps.add(manifest.category.toLowerCase());
  if (manifest.intent) caps.add(manifest.intent.toLowerCase());
  const id = manifest.id.toLowerCase();
  if (id.includes("paint")) caps.add("desktop.paint");
  if (/xlsx|spreadsheet|excel|csv/.test(`${id} ${manifest.tags.join(" ")}`)) caps.add("office.spreadsheet");
  if (manifest.runtimeRequirements.adapter === "file") caps.add("workspace.file");
  return [...caps];
}

export function catalogEntryFromManifest(manifest: ActionManifest): CompositionCatalogEntry {
  return {
    actionId: manifest.id,
    version: manifest.version,
    name: manifest.name,
    description: manifest.description,
    tags: manifest.tags,
    capabilities: capabilitiesFromManifest(manifest),
    inputKeys: propertyKeys(manifest.inputSchema),
    outputKeys: propertyKeys(manifest.outputSchema),
    runtime: manifest.runtimeRequirements.adapter,
    harness: null,
    governance: null,
  };
}

/**
 * Executable Hub Actions (published + enabled) with their Phase 12 governance records
 * (null when none exists yet). `allowActionIds` lets the user scope what a plan may use.
 */
export async function buildCompositionCatalog(
  options: {
    allowActionIds?: readonly string[];
    /** Phase 14: annotate Hub network listings for this user (license, security, price, budget, provider). */
    network?: { userId: string; budgetMinor?: number | null };
  } = {},
): Promise<{
  entries: CompositionCatalogEntry[];
  manifests: Map<string, ActionManifest>;
}> {
  const manifests = new Map<string, ActionManifest>();
  const entries: CompositionCatalogEntry[] = [];
  const allow = options.allowActionIds?.length ? new Set(options.allowActionIds) : null;
  for (const manifest of await listExecutableActions()) {
    if (allow && !allow.has(manifest.id)) continue;
    manifests.set(manifest.id, manifest);
    const entry = catalogEntryFromManifest(manifest);
    const records = await listGovernanceForAction(manifest.id);
    entry.governance = records.find((row) => row.version === manifest.version) ?? records[0] ?? null;
    if (options.network) {
      const [{ annotateNetworkListing }, { networkStore }] = await Promise.all([
        import("@/lib/action-platform/action-network/composition-gate"),
        import("@/lib/action-platform/action-network/store"),
      ]);
      entry.network = await annotateNetworkListing(networkStore(), manifest, options.network);
    }
    entries.push(entry);
  }
  return { entries, manifests };
}
