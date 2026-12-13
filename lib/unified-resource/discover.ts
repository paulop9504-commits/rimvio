import { searchHubResources } from "@/lib/resource-discovery/search";
import { consumeModeForType, type UnifiedResourceType } from "@/lib/unified-resource/types";

export function utteranceLooksLikeResourceShop(utterance: string): boolean {
  return /중고\s*(물건|상품|폰|에어팟)|에어팟|airpods|listing|허브에\s*올린\s*상품/i.test(utterance);
}

export async function discoverPublishedForAgent(utterance: string): Promise<{
  handled: boolean;
  hits: Array<{
    resourceId: string;
    title: string;
    resourceType: UnifiedResourceType;
    consumeMode: ReturnType<typeof consumeModeForType>;
    version: string;
  }>;
  note: string;
}> {
  if (!utteranceLooksLikeResourceShop(utterance)) {
    return { handled: false, hits: [], note: "" };
  }
  const found = await searchHubResources(utterance);
  const hits = found.hits
    .filter((row) => row.executable && (row.resourceType === "product" || row.resourceType === "service"))
    .slice(0, 8)
    .map((row) => ({
      resourceId: row.fileKey,
      title: row.title,
      resourceType: row.resourceType as UnifiedResourceType,
      consumeMode: consumeModeForType(row.resourceType as UnifiedResourceType),
      version: row.version,
    }));

  return {
    handled: true,
    hits,
    note:
      hits.length === 0
        ? "published product/service not found — do not invent listings"
        : `recommend/inquire only — source=${found.source} no checkout`,
  };
}
