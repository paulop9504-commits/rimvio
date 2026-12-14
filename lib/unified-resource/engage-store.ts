import { readdir } from "node:fs/promises";
import path from "node:path";
import { ensureDir, newId, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type {
  ResourceInquiryRecord,
  ResourceInquirySource,
  ResourceInquiryStatus,
  ResourceRecommendEvent,
} from "@/lib/unified-resource/engage-types";
import { INQUIRY_STATUSES } from "@/lib/unified-resource/engage-types";
import { getUnifiedResource } from "@/lib/unified-resource/store";

function inquiriesDir(): string {
  return path.join(platformRoot(), "resource-inquiries");
}

function recommendsDir(): string {
  return path.join(platformRoot(), "resource-recommends");
}

function inquiryFile(id: string): string {
  return path.join(inquiriesDir(), `${safeSegment(id)}.json`);
}

function recommendFile(id: string): string {
  return path.join(recommendsDir(), `${safeSegment(id)}.json`);
}

export async function getInquiry(id: string): Promise<ResourceInquiryRecord | null> {
  return readJson(inquiryFile(id));
}

export async function listInquiries(filter?: {
  resourceId?: string;
  inquirerId?: string;
  creatorId?: string;
  status?: ResourceInquiryStatus;
}): Promise<ResourceInquiryRecord[]> {
  await ensureDir(inquiriesDir());
  let names: string[] = [];
  try {
    names = await readdir(inquiriesDir());
  } catch {
    return [];
  }
  const out: ResourceInquiryRecord[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const row = await readJson<ResourceInquiryRecord>(path.join(inquiriesDir(), name));
    if (!row) continue;
    if (filter?.resourceId && row.resourceId !== filter.resourceId) continue;
    if (filter?.inquirerId && row.inquirerId !== filter.inquirerId) continue;
    if (filter?.creatorId && row.creatorId !== filter.creatorId) continue;
    if (filter?.status && row.status !== filter.status) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function createInquiry(input: {
  resourceId: string;
  inquirerId: string;
  message: string;
  source?: ResourceInquirySource;
  agentRunId?: string | null;
}): Promise<{ ok: true; inquiry: ResourceInquiryRecord } | { ok: false; reason: string }> {
  const resource = await getUnifiedResource(input.resourceId);
  if (!resource) {
    return { ok: false, reason: "resource_not_found" };
  }
  if (resource.status !== "published") {
    return { ok: false, reason: "resource_not_published" };
  }
  if (resource.resourceType !== "product" && resource.resourceType !== "service") {
    return { ok: false, reason: "not_product_or_service" };
  }
  if (resource.payload.kind === "service" && !resource.payload.service.inquiryEnabled) {
    return { ok: false, reason: "inquiry_disabled" };
  }

  const message = input.message.trim().slice(0, 2000);
  if (message.length < 2) {
    return { ok: false, reason: "message_required" };
  }

  const now = new Date().toISOString();
  const inquiry: ResourceInquiryRecord = {
    inquiryId: newId("inq"),
    resourceId: resource.resourceId,
    resourceType: resource.resourceType,
    resourceTitle: resource.title,
    resourceVersion: resource.version,
    creatorId: resource.creatorId,
    inquirerId: input.inquirerId || "guest",
    message,
    status: "open",
    source: input.source ?? "api",
    agentRunId: input.agentRunId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await writeJson(inquiryFile(inquiry.inquiryId), inquiry);
  return { ok: true, inquiry };
}

export async function updateInquiryStatus(
  inquiryId: string,
  status: ResourceInquiryStatus,
  actorId?: string,
): Promise<{ ok: true; inquiry: ResourceInquiryRecord } | { ok: false; reason: string }> {
  if (!INQUIRY_STATUSES.includes(status)) {
    return { ok: false, reason: "invalid_status" };
  }
  const current = await getInquiry(inquiryId);
  if (!current) {
    return { ok: false, reason: "not_found" };
  }
  if (actorId && actorId !== current.creatorId && actorId !== current.inquirerId && actorId !== "system") {
    return { ok: false, reason: "forbidden" };
  }
  const next: ResourceInquiryRecord = {
    ...current,
    status,
    updatedAt: new Date().toISOString(),
  };
  await writeJson(inquiryFile(next.inquiryId), next);
  return { ok: true, inquiry: next };
}

export async function recordRecommend(input: {
  resourceId: string;
  resourceType: "product" | "service";
  resourceTitle: string;
  resourceVersion: string;
  actorId: string;
  utterance: string;
  agentRunId?: string | null;
}): Promise<ResourceRecommendEvent> {
  const event: ResourceRecommendEvent = {
    eventId: newId("rec"),
    resourceId: input.resourceId,
    resourceType: input.resourceType,
    resourceTitle: input.resourceTitle,
    resourceVersion: input.resourceVersion,
    actorId: input.actorId || "guest",
    utterance: input.utterance.trim().slice(0, 500),
    agentRunId: input.agentRunId ?? null,
    createdAt: new Date().toISOString(),
  };
  await writeJson(recommendFile(event.eventId), event);
  return event;
}

export async function listRecommends(filter?: {
  resourceId?: string;
  actorId?: string;
}): Promise<ResourceRecommendEvent[]> {
  await ensureDir(recommendsDir());
  let names: string[] = [];
  try {
    names = await readdir(recommendsDir());
  } catch {
    return [];
  }
  const out: ResourceRecommendEvent[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const row = await readJson<ResourceRecommendEvent>(path.join(recommendsDir(), name));
    if (!row) continue;
    if (filter?.resourceId && row.resourceId !== filter.resourceId) continue;
    if (filter?.actorId && row.actorId !== filter.actorId) continue;
    out.push(row);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
