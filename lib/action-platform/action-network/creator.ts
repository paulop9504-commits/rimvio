import { createHash } from "node:crypto";
import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import { CREATOR_KINDS, type CreatorKind, type CreatorRecord, type NetworkActor } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

export const CREATOR_TERMS_VERSION = "2026-12-creator-terms-v1";

/** The text the creator consents to. The hash is stored with the consent so the exact version is provable. */
export const CREATOR_TERMS_TEXT = [
  "Rimvio 제작자 약관 (2026-12 v1)",
  "1. 제출한 Action의 정확성, 권리, 라이선스는 제작자가 책임집니다.",
  "2. 게시된 버전은 수정할 수 없고, 변경은 새 버전으로만 가능합니다.",
  "3. 보안·품질 문제가 확인되면 제한·중지될 수 있습니다.",
  "4. 정산은 약관의 수익 배분 정책과 환불·분쟁 결과에 따릅니다.",
  "5. 결제 제공자가 연결되기 전의 금액은 시뮬레이션이며 실제 지급이 아닙니다.",
].join("\n");

export const CREATOR_TERMS_HASH = createHash("sha256").update(CREATOR_TERMS_TEXT).digest("hex");

const TAX_STATUSES = ["unknown", "individual", "business", "exempt"] as const;

/** Creator-submitted text is untrusted: strip control chars + markup delimiters, cap length. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
}

function cleanLinks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value.slice(0, 5)) {
    if (typeof item !== "string") continue;
    try {
      const url = new URL(item.trim());
      if (url.protocol === "https:" || url.protocol === "http:") out.push(url.toString().slice(0, 300));
    } catch {
      /* ignore malformed links */
    }
  }
  return out;
}

export type RegisterCreatorInput = {
  kind: CreatorKind;
  displayName: string;
  bio?: string;
  links?: string[];
  acceptedTermsVersion: string;
  acceptedTermsHash?: string;
  taxCountry?: string | null;
  taxStatus?: (typeof TAX_STATUSES)[number];
};

function toCreator(row: Record<string, unknown>): CreatorRecord {
  return row as unknown as CreatorRecord;
}

export async function registerCreator(store: NetworkStore, actor: NetworkActor, input: RegisterCreatorInput): Promise<CreatorRecord> {
  if (!CREATOR_KINDS.includes(input.kind)) throw new NetworkError("bad_request", "invalid creator kind");
  const displayName = cleanText(input.displayName, 80);
  if (displayName.length < 2) throw new NetworkError("validation_failed", "displayName must be at least 2 characters");
  if (input.acceptedTermsVersion !== CREATOR_TERMS_VERSION) {
    throw new NetworkError("validation_failed", `creator terms ${CREATOR_TERMS_VERSION} must be accepted`);
  }
  if (input.acceptedTermsHash && input.acceptedTermsHash !== CREATOR_TERMS_HASH) {
    throw new NetworkError("validation_failed", "terms hash does not match the current terms text");
  }
  const taxStatus = input.taxStatus ?? "unknown";
  if (!TAX_STATUSES.includes(taxStatus)) throw new NetworkError("bad_request", "invalid taxStatus");
  const taxCountry = input.taxCountry ? cleanText(input.taxCountry, 2).toUpperCase() : null;

  return store.transaction(async (tx) => {
    const now = new Date().toISOString();
    const result = await tx.insert("creators", {
      id: newId("cr"),
      userId: actor.userId,
      kind: input.kind,
      displayName,
      bio: cleanText(input.bio ?? "", 500),
      links: cleanLinks(input.links),
      status: "active",
      tosVersion: CREATOR_TERMS_VERSION,
      tosAcceptedAt: now,
      tosHash: CREATOR_TERMS_HASH,
      taxCountry,
      taxStatus,
      createdAt: now,
      updatedAt: now,
    });
    const creator = toCreator(result.row);
    if (result.inserted) {
      await writeAudit(tx, {
        actor: { id: actor.userId, role: "creator" },
        event: "creator.registered",
        entityType: "creator",
        entityId: creator.id,
        detail: { kind: creator.kind, tosVersion: creator.tosVersion, tosHash: creator.tosHash },
      });
    }
    return creator;
  });
}

export async function updateCreatorProfile(
  store: NetworkStore,
  actor: NetworkActor,
  input: { displayName?: string; bio?: string; links?: string[] },
): Promise<CreatorRecord> {
  const creator = await requireCreator(store, actor);
  const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (input.displayName !== undefined) {
    const name = cleanText(input.displayName, 80);
    if (name.length < 2) throw new NetworkError("validation_failed", "displayName must be at least 2 characters");
    patch.displayName = name;
  }
  if (input.bio !== undefined) patch.bio = cleanText(input.bio, 500);
  if (input.links !== undefined) patch.links = cleanLinks(input.links);
  const row = await store.update("creators", creator.id, patch);
  await writeAudit(store, {
    actor: { id: actor.userId, role: "creator" },
    event: "creator.profile_updated",
    entityType: "creator",
    entityId: creator.id,
  });
  return toCreator(row);
}

export async function getCreatorForUser(store: NetworkStore, userId: string): Promise<CreatorRecord | null> {
  const rows = await store.find("creators", { userId });
  return rows[0] ? toCreator(rows[0]) : null;
}

export async function getCreator(store: NetworkStore, creatorId: string): Promise<CreatorRecord | null> {
  const row = await store.get("creators", creatorId);
  return row ? toCreator(row) : null;
}

export async function requireCreator(store: NetworkStore, actor: NetworkActor): Promise<CreatorRecord> {
  const creator = await getCreatorForUser(store, actor.userId);
  if (!creator) throw new NetworkError("forbidden", "register as a creator first");
  if (creator.status !== "active") throw new NetworkError("forbidden", "creator account is suspended");
  return creator;
}

/** Ownership guard: a creator can only touch resources whose creatorId is their own. */
export function assertOwns(creator: CreatorRecord, resourceCreatorId: string): void {
  if (creator.id !== resourceCreatorId) throw new NetworkError("forbidden", "this resource belongs to another creator");
}

/** Public profile: no user id, no tax data. */
export function publicCreatorProfile(creator: CreatorRecord) {
  return {
    id: creator.id,
    kind: creator.kind,
    displayName: creator.displayName,
    bio: creator.bio,
    links: creator.links,
    since: creator.createdAt,
  };
}
