import { createHash } from "node:crypto";
import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { assertOwns, cleanText, requireCreator } from "@/lib/action-platform/action-network/creator";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { findPublication } from "@/lib/action-platform/action-network/publishing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import { LICENSE_KINDS, type LicenseKind, type LicenseRecord, type NetworkActor } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

function toLicense(row: Record<string, unknown>): LicenseRecord {
  return row as unknown as LicenseRecord;
}

export type DefineLicenseInput = {
  actionId: string;
  version: string;
  kind: LicenseKind;
  commercialUse?: boolean;
  redistribution?: boolean;
  modification?: boolean;
  scope?: string;
  termDays?: number | null;
  validFrom?: string;
  validUntil?: string | null;
  termsText: string;
  allowedUserIds?: string[];
};

/** Kinds whose runs need a contract / entitlement flow that is not built yet. They can be listed, not run. */
export const CONTRACT_ONLY_KINDS: readonly LicenseKind[] = ["SUBSCRIPTION", "ENTERPRISE_LICENSE", "CUSTOM"];

export function isPaidKind(kind: LicenseKind): boolean {
  return kind === "PAID_PER_EXECUTION" || kind === "SUBSCRIPTION" || kind === "ENTERPRISE_LICENSE";
}

/**
 * A license belongs to exactly one (action, version) and is immutable once defined (append-only table).
 * It can only be defined while the publication is still a DRAFT, so a published version never changes terms.
 */
export async function defineLicense(store: NetworkStore, actor: NetworkActor, input: DefineLicenseInput): Promise<LicenseRecord> {
  const creator = await requireCreator(store, actor);
  if (!LICENSE_KINDS.includes(input.kind)) throw new NetworkError("bad_request", "invalid license kind");
  const termsText = cleanText(input.termsText, 8000);
  if (termsText.length < 10) throw new NetworkError("validation_failed", "termsText must be at least 10 characters");
  const now = new Date().toISOString();
  const validFrom = input.validFrom ?? now;
  const validUntil = input.validUntil ?? null;
  if (Number.isNaN(Date.parse(validFrom)) || (validUntil !== null && Number.isNaN(Date.parse(validUntil)))) {
    throw new NetworkError("validation_failed", "invalid license dates");
  }
  if (validUntil !== null && Date.parse(validUntil) <= Date.parse(validFrom)) {
    throw new NetworkError("validation_failed", "validUntil must be after validFrom");
  }
  if (input.termDays !== undefined && input.termDays !== null && (!Number.isInteger(input.termDays) || input.termDays < 1)) {
    throw new NetworkError("validation_failed", "termDays must be a positive integer");
  }
  const allowedUserIds = (input.allowedUserIds ?? []).map((id) => cleanText(id, 120)).filter(Boolean);
  if (input.kind === "PRIVATE" && allowedUserIds.length === 0) {
    throw new NetworkError("validation_failed", "PRIVATE license needs allowedUserIds");
  }

  return store.transaction(async (tx) => {
    const pub = await findPublication(tx, input.actionId, input.version);
    if (!pub) throw new NetworkError("not_found", "submit the version before defining its license");
    assertOwns(creator, pub.creatorId);
    if (pub.state !== "DRAFT") throw new NetworkError("immutable", `license is fixed once the version leaves DRAFT (is ${pub.state})`);

    const result = await tx.insert("licenses", {
      id: newId("lic"),
      actionId: input.actionId,
      version: input.version,
      creatorId: creator.id,
      kind: input.kind,
      commercialUse: input.commercialUse ?? false,
      redistribution: input.redistribution ?? false,
      modification: input.modification ?? false,
      scope: cleanText(input.scope ?? "", 300),
      termDays: input.termDays ?? null,
      validFrom,
      validUntil,
      termsText,
      termsHash: createHash("sha256").update(termsText).digest("hex"),
      allowedUserIds,
      createdAt: now,
    });
    if (!result.inserted) throw new NetworkError("immutable", "this version already has a license; licenses cannot be edited");
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "creator" },
      event: "license.defined",
      entityType: "license",
      entityId: String(result.row.id),
      detail: { actionId: input.actionId, version: input.version, kind: input.kind },
    });
    return toLicense(result.row);
  });
}

export async function getLicense(store: NetworkStore, actionId: string, version: string): Promise<LicenseRecord | null> {
  const rows = await store.find("licenses", { actionId, version });
  return rows[0] ? toLicense(rows[0]) : null;
}

export async function acceptLicense(store: NetworkStore, actor: NetworkActor, licenseId: string) {
  const row = await store.get("licenses", licenseId);
  if (!row) throw new NetworkError("not_found", "license not found");
  const license = toLicense(row);
  const result = await store.insert("licenseConsents", {
    id: newId("lcn"),
    licenseId,
    userId: actor.userId,
    termsHash: license.termsHash,
    acceptedAt: new Date().toISOString(),
  });
  if (result.inserted) {
    await writeAudit(store, {
      actor: { id: actor.userId, role: "user" },
      event: "license.accepted",
      entityType: "license",
      entityId: licenseId,
      detail: { termsHash: license.termsHash },
    });
  }
  return result.row;
}

export type LicenseCheck = {
  valid: boolean;
  reason: string;
  license: LicenseRecord | null;
  consentRequired: boolean;
  consented: boolean;
};

/**
 * Execution gate: an invalid license blocks the run. `reason` is stable text for UI + audit.
 */
export async function checkLicense(
  store: NetworkStore,
  input: { actionId: string; version: string; userId: string; at?: string },
): Promise<LicenseCheck> {
  const license = await getLicense(store, input.actionId, input.version);
  if (!license) return { valid: false, reason: "no_license", license: null, consentRequired: false, consented: false };
  const at = Date.parse(input.at ?? new Date().toISOString());
  const base = { license, consentRequired: license.kind !== "FREE", consented: false };

  if (at < Date.parse(license.validFrom)) return { ...base, valid: false, reason: "not_yet_valid" };
  if (license.validUntil && at >= Date.parse(license.validUntil)) return { ...base, valid: false, reason: "expired" };
  if (CONTRACT_ONLY_KINDS.includes(license.kind)) {
    return { ...base, valid: false, reason: "contract_billing_not_implemented" };
  }
  if (license.kind === "PRIVATE" && license.creatorId !== input.userId && !license.allowedUserIds.includes(input.userId)) {
    const owner = await store.get("creators", license.creatorId);
    if (!owner || owner.userId !== input.userId) return { ...base, valid: false, reason: "private_not_allowed" };
  }
  if (base.consentRequired) {
    const consent = await store.find("licenseConsents", { licenseId: license.id, userId: input.userId });
    const consented = consent[0]?.termsHash === license.termsHash;
    if (!consented) return { ...base, valid: false, reason: "consent_required", consented: false };
    return { ...base, valid: true, reason: "ok", consented: true };
  }
  return { ...base, valid: true, reason: "ok" };
}
