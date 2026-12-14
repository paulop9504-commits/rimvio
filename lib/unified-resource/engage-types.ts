import type { UnifiedResourceType } from "@/lib/unified-resource/types";

/** Inquiry lifecycle — no checkout / payment states. */
export type ResourceInquiryStatus = "open" | "replied" | "closed" | "cancelled";

export type ResourceInquirySource = "agent" | "api";

export type ResourceInquiryRecord = {
  inquiryId: string;
  resourceId: string;
  resourceType: Extract<UnifiedResourceType, "product" | "service">;
  resourceTitle: string;
  resourceVersion: string;
  /** Resource owner (seller / provider). */
  creatorId: string;
  /** Who asked. */
  inquirerId: string;
  message: string;
  status: ResourceInquiryStatus;
  source: ResourceInquirySource;
  agentRunId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Agent recommend impression — tracking only, never a purchase. */
export type ResourceRecommendEvent = {
  eventId: string;
  resourceId: string;
  resourceType: Extract<UnifiedResourceType, "product" | "service">;
  resourceTitle: string;
  resourceVersion: string;
  actorId: string;
  utterance: string;
  agentRunId: string | null;
  createdAt: string;
};

export const INQUIRY_STATUSES: ResourceInquiryStatus[] = ["open", "replied", "closed", "cancelled"];
