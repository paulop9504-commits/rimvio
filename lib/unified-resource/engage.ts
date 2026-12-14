import {
  createInquiry,
  listInquiries,
  recordRecommend,
} from "@/lib/unified-resource/engage-store";
import type { ResourceInquiryRecord, ResourceRecommendEvent } from "@/lib/unified-resource/engage-types";
import type { UnifiedResourceType } from "@/lib/unified-resource/types";

export type ShopHit = {
  resourceId: string;
  title: string;
  resourceType: UnifiedResourceType;
  consumeMode: string;
  version: string;
};

export function utteranceLooksLikeInquiry(utterance: string): boolean {
  return /문의|견적|상담|inquire|inquiry|문의\s*해|연락\s*해|관심\s*있/i.test(utterance);
}

/**
 * After Discovery: log recommends for product hits; open inquiries when
 * inquire intent or service consumeMode — never checkout.
 */
export async function trackShopEngage(input: {
  utterance: string;
  actorId: string;
  agentRunId: string;
  hits: ShopHit[];
}): Promise<{
  recommends: ResourceRecommendEvent[];
  inquiries: ResourceInquiryRecord[];
  skipped: Array<{ resourceId: string; reason: string }>;
  note: string;
}> {
  const recommends: ResourceRecommendEvent[] = [];
  const inquiries: ResourceInquiryRecord[] = [];
  const skipped: Array<{ resourceId: string; reason: string }> = [];
  const wantInquire = utteranceLooksLikeInquiry(input.utterance);

  for (const hit of input.hits) {
    if (hit.resourceType !== "product" && hit.resourceType !== "service") {
      skipped.push({ resourceId: hit.resourceId, reason: "not_product_or_service" });
      continue;
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/.test(hit.resourceId)) {
      skipped.push({ resourceId: hit.resourceId, reason: "invalid_resource_id" });
      continue;
    }

    const rec = await recordRecommend({
      resourceId: hit.resourceId,
      resourceType: hit.resourceType,
      resourceTitle: hit.title,
      resourceVersion: hit.version,
      actorId: input.actorId,
      utterance: input.utterance,
      agentRunId: input.agentRunId,
    });
    recommends.push(rec);

    const shouldInquire =
      wantInquire || hit.consumeMode === "inquire" || hit.resourceType === "service";
    if (!shouldInquire) continue;

    const created = await createInquiry({
      resourceId: hit.resourceId,
      inquirerId: input.actorId,
      message: input.utterance.trim().slice(0, 500) || `관심 문의: ${hit.title}`,
      source: "agent",
      agentRunId: input.agentRunId,
    });
    if (created.ok) {
      inquiries.push(created.inquiry);
    } else {
      skipped.push({ resourceId: hit.resourceId, reason: created.reason });
    }
  }

  const noteParts = [
    `recommends=${recommends.length}`,
    `inquiries=${inquiries.length}`,
    "no checkout",
  ];
  if (skipped.length > 0) {
    noteParts.push(`skipped=${skipped.map((s) => `${s.resourceId}:${s.reason}`).join(",")}`);
  }

  return { recommends, inquiries, skipped, note: noteParts.join(" · ") };
}

export async function inquiryCountsForResource(resourceId: string): Promise<{
  open: number;
  total: number;
}> {
  const all = await listInquiries({ resourceId });
  return {
    open: all.filter((row) => row.status === "open").length,
    total: all.length,
  };
}
