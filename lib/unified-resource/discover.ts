import { searchHubResources } from "@/lib/resource-discovery/search";
import { utteranceLooksLikeInquiry } from "@/lib/unified-resource/engage";
import { consumeModeForType, type UnifiedResourceType } from "@/lib/unified-resource/types";

export function utteranceLooksLikeResourceShop(utterance: string): boolean {
  if (utteranceLooksLikeInquiry(utterance) && /서비스|상품|제품|중고|에어팟|listing|허브/i.test(utterance)) {
    return true;
  }
  return /중고\s*(물건|상품|폰|에어팟)|에어팟|airpods|listing|허브에\s*올린\s*상품|서비스\s*(문의|견적|상담)|외주\s*문의/i.test(
    utterance,
  );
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
  const seen = new Set<string>();
  const hits = found.hits
    .filter((row) => row.executable && (row.resourceType === "product" || row.resourceType === "service"))
    .map((row) => {
      // Prefer unified resourceId; skip Hub passport keys like "product:ur_…"
      const resourceId = row.fileKey.includes(":")
        ? row.fileKey.split(":").slice(1).join(":")
        : row.fileKey;
      return {
        resourceId,
        title: row.title,
        resourceType: row.resourceType as UnifiedResourceType,
        consumeMode: consumeModeForType(row.resourceType as UnifiedResourceType),
        version: row.version,
      };
    })
    .filter((row) => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/.test(row.resourceId)) return false;
      if (seen.has(row.resourceId)) return false;
      seen.add(row.resourceId);
      return true;
    })
    .slice(0, 8);

  return {
    handled: true,
    hits,
    note:
      hits.length === 0
        ? "published product/service not found — do not invent listings"
        : `recommend/inquire only — source=${found.source} no checkout`,
  };
}
