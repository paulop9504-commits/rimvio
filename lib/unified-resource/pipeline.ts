import { putResource } from "@/lib/resource-pools/catalog";
import type { ResourcePassport } from "@/lib/resource-pools/types";
import {
  consumeModeForType,
  poolForType,
  type UnifiedResourceRecord,
  type UnifiedValidation,
} from "@/lib/unified-resource/types";
import { putUnifiedResource } from "@/lib/unified-resource/store";

export function validateUnifiedResource(record: UnifiedResourceRecord): UnifiedValidation {
  const checks: UnifiedValidation["checks"] = [];
  const type = record.resourceType;
  const payload = record.payload;

  checks.push({
    rule: "title",
    passed: record.title.trim().length >= 2 && record.title !== "Untitled",
    detail: "title required",
  });

  if (payload.kind === "product") {
    const p = payload.product;
    checks.push({ rule: "product.price", passed: typeof p.priceKrw === "number" && p.priceKrw > 0, detail: "priceKrw > 0" });
    checks.push({ rule: "product.image", passed: p.imageUrls.some((u) => u.trim().length > 0), detail: "at least one image URL" });
    checks.push({ rule: "product.category", passed: p.category.trim().length > 0, detail: "category" });
  }
  if (payload.kind === "service") {
    const s = payload.service;
    checks.push({ rule: "service.scope", passed: s.scope.trim().length > 0, detail: "scope" });
    checks.push({
      rule: "service.price_or_note",
      passed: (typeof s.priceKrw === "number" && s.priceKrw >= 0) || s.priceNote.trim().length > 0,
      detail: "price or note",
    });
  }
  if (payload.kind === "knowledge") {
    const k = payload.knowledge;
    checks.push({ rule: "knowledge.body", passed: k.body.trim().length > 20, detail: "body" });
    checks.push({ rule: "knowledge.source", passed: k.source.trim().length > 0, detail: "source required" });
  }
  if (payload.kind === "agent") {
    checks.push({
      rule: "agent.runtime",
      passed: false,
      detail: "Agent/Application runtime is not shipped — cannot publish as executable",
    });
  }
  if (payload.kind === "studio") {
    checks.push({
      rule: "studio.project",
      passed: Boolean(payload.studio.studioProjectId),
      detail: "complete validation in Studio (code/tests); this record only links",
    });
  }

  const failed = checks.some((c) => !c.passed);
  return {
    status: failed ? "fail" : "pass",
    checks,
    at: new Date().toISOString(),
  };
}

export async function saveConfigure(record: UnifiedResourceRecord): Promise<UnifiedResourceRecord> {
  const next: UnifiedResourceRecord = {
    ...record,
    status: record.status === "published" ? "published" : "configure",
    updatedAt: new Date().toISOString(),
  };
  await putUnifiedResource(next);
  return next;
}

export async function runValidate(record: UnifiedResourceRecord): Promise<UnifiedResourceRecord> {
  const validation = validateUnifiedResource(record);
  const next: UnifiedResourceRecord = {
    ...record,
    validation,
    status: validation.status === "pass" ? "validated" : record.status === "published" ? "published" : "configure",
    updatedAt: new Date().toISOString(),
  };
  await putUnifiedResource(next);
  return next;
}

export async function markPreview(record: UnifiedResourceRecord): Promise<UnifiedResourceRecord> {
  if (record.validation?.status !== "pass") {
    throw new Error("preview_requires_validation_pass");
  }
  const next: UnifiedResourceRecord = { ...record, status: "preview", updatedAt: new Date().toISOString() };
  await putUnifiedResource(next);
  return next;
}

export async function publishUnifiedResource(
  record: UnifiedResourceRecord,
  actorId: string,
): Promise<UnifiedResourceRecord> {
  if (record.creatorId !== actorId && actorId !== "system") {
    throw new Error("publish_forbidden");
  }
  const validation = validateUnifiedResource(record);
  if (validation.status !== "pass") {
    throw new Error("publish_blocked_validation");
  }
  if (record.resourceType === "agent") {
    throw new Error("agent_runtime_not_shipped");
  }
  if (record.payload.kind === "studio") {
    throw new Error("publish_in_studio");
  }

  const pool = poolForType(record.resourceType);
  const version = record.version.startsWith("0.") ? "1.0.0" : bumpPatch(record.version);
  const passport: ResourcePassport = {
    id: record.resourceId,
    version,
    pool,
    name: record.title,
    description: record.description || record.title,
    purpose: `consume:${consumeModeForType(record.resourceType)}`,
    category: record.resourceType,
    creatorId: record.creatorId,
    providerId: record.creatorId,
    source: "unified-resource",
    license: "creator",
    verificationStatus: "verified",
    permissions: [`${consumeModeForType(record.resourceType)}`],
    compatibility: ["hub.unified@1"],
    usageCount: record.usageCount,
    updatedAt: new Date().toISOString(),
  };
  await putResource(passport);

  const next: UnifiedResourceRecord = {
    ...record,
    status: "published",
    version,
    validation,
    publishedPoolRef: { pool, id: record.resourceId, version },
    updatedAt: new Date().toISOString(),
  };
  await putUnifiedResource(next);
  return next;
}

function bumpPatch(version: string): string {
  const parts = version.split(".").map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return "1.0.0";
  return `${parts[0]}.${parts[1]}.${(parts[2] ?? 0) + 1}`;
}

export async function archiveUnifiedResource(record: UnifiedResourceRecord): Promise<UnifiedResourceRecord> {
  const next: UnifiedResourceRecord = { ...record, status: "archived", updatedAt: new Date().toISOString() };
  await putUnifiedResource(next);
  return next;
}
