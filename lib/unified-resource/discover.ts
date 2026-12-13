import { listUnifiedResources } from "@/lib/unified-resource/store";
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
  const published = await listUnifiedResources({ status: "published" });
  const q = utterance.toLowerCase();
  const hits = published
    .filter((row) => row.visibility === "public" || row.visibility === "unlisted")
    .filter((row) => row.resourceType === "product" || row.resourceType === "service")
    .filter(
      (row) =>
        row.title.toLowerCase().includes(q.slice(0, 12)) ||
        /에어팟|airpods|상품|중고/.test(utterance),
    )
    .slice(0, 8)
    .map((row) => ({
      resourceId: row.resourceId,
      title: row.title,
      resourceType: row.resourceType,
      consumeMode: consumeModeForType(row.resourceType),
      version: row.version,
    }));

  return {
    handled: true,
    hits,
    note:
      hits.length === 0
        ? "published product/service not found — do not invent listings"
        : "recommend/inquire only — not invoke, no checkout",
  };
}
