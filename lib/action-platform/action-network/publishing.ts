import { createHash } from "node:crypto";
import {
  createGovernanceRecord,
  GOVERNANCE_TRANSITIONS,
  runFullTrustPipeline,
  scanActionSecurity,
  transitionGovernance,
} from "@/lib/action-platform/action-trust/engine";
import { loadGovernanceRecord, saveGovernanceRecord } from "@/lib/action-platform/action-trust/store";
import type { GovernanceState } from "@/lib/action-platform/action-trust/types";
import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { hasRole, requireRole } from "@/lib/action-platform/action-network/actor";
import { assertOwns, cleanText, getCreator, requireCreator } from "@/lib/action-platform/action-network/creator";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import {
  PUBLICATION_TRANSITIONS,
  type ChecklistItem,
  type NetworkActor,
  type PublicationRecord,
  type PublicationState,
  type VerificationEvidence,
} from "@/lib/action-platform/action-network/types";
import { BUILTIN_ACTIONS } from "@/lib/action-platform/builtins";
import { loadKnowledgeRecord } from "@/lib/action-platform/knowledge-learning/store";
import { getAction, publishAction, setActionDeployment } from "@/lib/action-platform/registry";
import { executeAction } from "@/lib/action-platform/runtime";
import type { ActionManifest } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";
import { newId } from "@/lib/action-platform/ids";

const SEMVER = /^\d+\.\d+\.\d+$/;

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashManifest(manifest: unknown): string {
  return createHash("sha256").update(canonicalJson(manifest)).digest("hex");
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  }
  return 0;
}

function toPublication(row: Record<string, unknown>): PublicationRecord {
  return row as unknown as PublicationRecord;
}

function actorAudit(actor: NetworkActor) {
  return { id: actor.userId, role: (hasRole(actor, "reviewer") ? "reviewer" : "creator") as "reviewer" | "creator" };
}

export async function getPublication(store: NetworkStore, id: string): Promise<PublicationRecord | null> {
  const row = await store.get("publications", id);
  return row ? toPublication(row) : null;
}

export async function findPublication(store: NetworkStore, actionId: string, version: string): Promise<PublicationRecord | null> {
  const rows = await store.find("publications", { actionId, version });
  return rows[0] ? toPublication(rows[0]) : null;
}

export async function listPublications(store: NetworkStore, where: Record<string, unknown> = {}): Promise<PublicationRecord[]> {
  return (await store.find("publications", where, { orderBy: "updatedAt", desc: true })).map(toPublication);
}

async function requirePublication(store: NetworkStore, id: string): Promise<PublicationRecord> {
  const pub = await getPublication(store, id);
  if (!pub) throw new NetworkError("not_found", "publication not found");
  return pub;
}

async function moveTo(
  store: NetworkStore,
  pub: PublicationRecord,
  next: PublicationState,
  actor: NetworkActor,
  reason: string,
  patch: Record<string, unknown> = {},
): Promise<PublicationRecord> {
  if (!PUBLICATION_TRANSITIONS[pub.state].includes(next)) {
    throw new NetworkError("invalid_transition", `publication ${pub.state} -> ${next} is not allowed`);
  }
  const verification = (patch.verification as VerificationEvidence | undefined) ?? pub.verification;
  if ((next === "VERIFIED" || next === "APPROVED" || next === "PUBLISHED") && verification?.verified !== true) {
    throw new NetworkError("validation_failed", `cannot reach ${next} without passing verification evidence`);
  }
  const row = await store.update("publications", pub.id, {
    ...patch,
    state: next,
    updatedAt: new Date().toISOString(),
  });
  await writeAudit(store, {
    actor: actorAudit(actor),
    event: "publication.transition",
    entityType: "publication",
    entityId: pub.id,
    detail: { actionId: pub.actionId, version: pub.version, from: pub.state, to: next, reason },
  });
  return toPublication(row);
}

/* ------------------------------------------------------------------ */
/* 1. submit (DRAFT)                                                    */
/* ------------------------------------------------------------------ */

export async function submitPublication(
  store: NetworkStore,
  actor: NetworkActor,
  input: { manifest: unknown; knowledgeId?: string | null },
): Promise<PublicationRecord> {
  const creator = await requireCreator(store, actor);
  const parsed = validateActionManifest(input.manifest);
  if (!parsed.ok) throw new NetworkError("validation_failed", `manifest invalid: ${parsed.errors.join("; ")}`);

  // Ownership is stamped by the server from the authenticated creator. A manifest cannot claim another identity.
  const declaredCreator = parsed.manifest.metadata.creatorId;
  const manifest: ActionManifest = structuredClone(parsed.manifest);
  manifest.metadata = { ...manifest.metadata, creatorId: creator.id };
  manifest.name = cleanText(manifest.name, 120) || manifest.id;
  manifest.description = cleanText(manifest.description, 2000);

  if (!SEMVER.test(manifest.version)) throw new NetworkError("validation_failed", "version must be MAJOR.MINOR.PATCH");
  if (BUILTIN_ACTIONS.some((builtin) => builtin.id === manifest.id)) {
    throw new NetworkError("conflict", "built-in Action ids cannot be published by creators");
  }

  if (input.knowledgeId) {
    const knowledge = await loadKnowledgeRecord(input.knowledgeId);
    if (!knowledge) throw new NetworkError("not_found", "knowledge record not found");
    if (knowledge.lifecycle !== "APPROVED" && knowledge.lifecycle !== "PUBLISHED") {
      throw new NetworkError("validation_failed", "knowledge must be APPROVED (Phase 11 promotion) before network publishing");
    }
  }

  return store.transaction(async (tx) => {
    const siblings = await listPublications(tx, { actionId: manifest.id });
    const foreign = siblings.find((row) => row.creatorId !== creator.id);
    if (foreign) throw new NetworkError("conflict", "this Action id belongs to another creator");

    const same = siblings.find((row) => row.version === manifest.version);
    const hash = hashManifest(manifest);
    const now = new Date().toISOString();

    if (same) {
      if (same.state !== "DRAFT") {
        throw new NetworkError(
          "immutable",
          `version ${manifest.version} is ${same.state}; submitted versions cannot change. Publish a new version.`,
        );
      }
      const row = await tx.update("publications", same.id, {
        manifest,
        manifestHash: hash,
        checklist: [],
        verification: null,
        review: null,
        updatedAt: now,
      });
      await writeAudit(tx, {
        actor: { id: actor.userId, role: "creator" },
        event: "publication.draft_updated",
        entityType: "publication",
        entityId: same.id,
        detail: { hash },
      });
      return toPublication(row);
    }

    const newer = siblings.find((row) => compareSemver(row.version, manifest.version) >= 0);
    if (newer) {
      throw new NetworkError("conflict", `version must be greater than existing ${newer.version}`);
    }

    const result = await tx.insert("publications", {
      id: newId("pub"),
      actionId: manifest.id,
      version: manifest.version,
      creatorId: creator.id,
      state: "DRAFT",
      manifestHash: hash,
      manifest,
      checklist: [],
      verification: null,
      review: null,
      governanceState: null,
      securityVerdict: null,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "creator" },
      event: "publication.submitted",
      entityType: "publication",
      entityId: String(result.row.id),
      detail: {
        actionId: manifest.id,
        version: manifest.version,
        hash,
        declaredCreatorId: declaredCreator,
        knowledgeId: input.knowledgeId ?? null,
      },
    });
    return toPublication(result.row);
  });
}

/* ------------------------------------------------------------------ */
/* 2. validate (DRAFT -> VALIDATING -> UNDER_REVIEW | DRAFT)            */
/* ------------------------------------------------------------------ */

export async function buildChecklist(store: NetworkStore, pub: PublicationRecord): Promise<ChecklistItem[]> {
  const manifest = pub.manifest as unknown as ActionManifest;
  const items: ChecklistItem[] = [];
  const add = (id: string, label: string, passed: boolean, detail: string, blocking = true) =>
    items.push({ id, label, passed, detail, blocking });

  const parsed = validateActionManifest(manifest);
  add("manifest_valid", "Action Standard manifest", parsed.ok, parsed.ok ? "valid" : parsed.errors.join("; ").slice(0, 300));

  const creator = await getCreator(store, pub.creatorId);
  add("creator_active", "Creator account active", creator?.status === "active", creator ? creator.status : "missing");
  add(
    "terms_accepted",
    "Creator terms accepted",
    Boolean(creator?.tosAcceptedAt && creator.tosHash),
    creator ? `${creator.tosVersion}` : "missing",
  );

  const security = scanActionSecurity(manifest);
  add(
    "security_scan",
    "Static security scan",
    security.verdict !== "BLOCKED",
    `${security.verdict}${security.findings.length ? ` (${security.findings.length} findings)` : ""}`,
  );

  const destructive = manifest.permissions.filter((p) => p.destructive || p.risk === "critical");
  add(
    "no_destructive_permissions",
    "No destructive / critical permissions in network supply",
    destructive.length === 0,
    destructive.length ? destructive.map((p) => p.id).join(", ") : "none",
  );

  const testInput = manifest.metadata.testInput;
  add("test_input", "Verification test input present", Boolean(testInput && typeof testInput === "object"), "metadata.testInput");

  const licenses = await store.find("licenses", { actionId: pub.actionId, version: pub.version });
  add("license_defined", "License defined for this version", licenses.length > 0, licenses[0] ? String(licenses[0].kind) : "none");

  const license = licenses[0];
  const kind = license ? String(license.kind) : null;
  const needsPrice = kind === "PAID_PER_EXECUTION" || kind === "SUBSCRIPTION" || kind === "ENTERPRISE_LICENSE";
  const prices = await store.find("pricePlans", { actionId: pub.actionId }, { orderBy: "priceVersion", desc: true, limit: 1 });
  add(
    "price_defined",
    "Price defined for paid license",
    !needsPrice || prices.length > 0,
    needsPrice ? (prices[0] ? `v${String(prices[0].priceVersion)}` : "missing") : "free / not required",
  );

  add("description", "Description is informative", manifest.description.trim().length >= 20, "min 20 chars", false);
  add("recovery", "Recovery strategy declared", Boolean(manifest.recovery?.strategy), manifest.recovery?.strategy ?? "none", false);
  return items;
}

export async function validatePublication(store: NetworkStore, actor: NetworkActor, id: string): Promise<PublicationRecord> {
  const creator = await requireCreator(store, actor);
  return store.transaction(async (tx) => {
    const pub = await requirePublication(tx, id);
    assertOwns(creator, pub.creatorId);
    if (pub.state !== "DRAFT") throw new NetworkError("invalid_transition", `validation starts from DRAFT (is ${pub.state})`);
    const validating = await moveTo(tx, pub, "VALIDATING", actor, "validation started");
    const checklist = await buildChecklist(tx, validating);
    const blockingFailed = checklist.filter((item) => item.blocking && !item.passed);
    const security = scanActionSecurity(validating.manifest as unknown as ActionManifest);
    if (blockingFailed.length) {
      return moveTo(tx, validating, "DRAFT", actor, `checklist failed: ${blockingFailed.map((i) => i.id).join(",")}`, {
        checklist,
        securityVerdict: security.verdict,
      });
    }
    return moveTo(tx, validating, "UNDER_REVIEW", actor, "checklist passed", { checklist, securityVerdict: security.verdict });
  });
}

/* ------------------------------------------------------------------ */
/* 3. verify (UNDER_REVIEW -> VERIFIED | REJECTED), a real execution     */
/* ------------------------------------------------------------------ */

export async function verifyPublication(store: NetworkStore, actor: NetworkActor, id: string): Promise<PublicationRecord> {
  const pub0 = await requirePublication(store, id);
  if (!hasRole(actor, "reviewer") && !hasRole(actor, "operator")) {
    const creator = await requireCreator(store, actor);
    assertOwns(creator, pub0.creatorId);
  }
  if (pub0.state !== "UNDER_REVIEW") {
    throw new NetworkError("invalid_transition", `verification runs from UNDER_REVIEW (is ${pub0.state})`);
  }
  const manifest = pub0.manifest as unknown as ActionManifest;
  const testInput = (manifest.metadata.testInput ?? {}) as Record<string, unknown>;

  // The server runs the Action itself. The creator cannot attach evidence.
  let evidence: VerificationEvidence;
  try {
    const record = await executeAction(manifest, testInput, { actorId: "network-verification", recordUsage: false });
    const verified = record.status === "succeeded" && record.verified === true && record.outcome === "succeeded";
    evidence = {
      executionId: record.id,
      evidenceId: record.evidenceId,
      verified,
      outcome: record.outcome,
      dataMode: record.dataMode,
      at: new Date().toISOString(),
      detail: verified ? "verified execution" : (record.failureReason ?? `status=${record.status} verified=${record.verified}`),
    };
  } catch (error) {
    evidence = {
      executionId: null,
      evidenceId: null,
      verified: false,
      outcome: "failed",
      dataMode: null,
      at: new Date().toISOString(),
      detail: error instanceof Error ? error.message.slice(0, 300) : "execution threw",
    };
  }

  return store.transaction(async (tx) => {
    const pub = await requirePublication(tx, id);
    if (pub.state !== "UNDER_REVIEW") throw new NetworkError("conflict", "publication changed during verification");
    if (!evidence.verified) {
      return moveTo(tx, pub, "REJECTED", actor, `verification failed: ${evidence.detail}`, { verification: evidence });
    }
    return moveTo(tx, pub, "VERIFIED", actor, "verification passed", { verification: evidence });
  });
}

/* ------------------------------------------------------------------ */
/* 4. review (VERIFIED -> APPROVED | REJECTED) via Phase 12 governance   */
/* ------------------------------------------------------------------ */

export async function reviewPublication(
  store: NetworkStore,
  actor: NetworkActor,
  id: string,
  input: { decision: "approve" | "reject"; note: string },
): Promise<PublicationRecord> {
  requireRole(actor, "reviewer");
  const preview = await requirePublication(store, id);
  const creator = await getCreator(store, preview.creatorId);
  if (creator?.userId === actor.userId) throw new NetworkError("forbidden", "a creator cannot review their own Action");
  const note = cleanText(input.note, 500);
  const reviewBase = { reviewerId: actor.userId, note, at: new Date().toISOString() };

  return store.transaction(async (tx) => {
    const pub = await requirePublication(tx, id);
    if (pub.state !== "VERIFIED") throw new NetworkError("invalid_transition", `review needs VERIFIED (is ${pub.state})`);
    if (input.decision === "reject") {
      return moveTo(tx, pub, "REJECTED", actor, `rejected: ${note}`, { review: { ...reviewBase, decision: "reject" } });
    }

    const manifest = pub.manifest as unknown as ActionManifest;
    let record =
      (await loadGovernanceRecord(manifest.id, manifest.version)) ??
      createGovernanceRecord({ manifest, provenance: { creatorId: pub.creatorId, source: "hub" } });
    record = runFullTrustPipeline({
      manifest,
      record,
      hasVerificationEvidence: pub.verification?.verified === true,
      hasDocs: manifest.description.length >= 20,
    });
    if (record.state === "DRAFT") {
      transitionGovernance({ record, next: "IN_REVIEW", reason: "network review", actor: actor.userId });
    }
    if (record.security?.blocksDistribution) {
      transitionGovernance({ record, next: "REJECTED", reason: `security ${record.security.verdict}`, actor: actor.userId });
      await saveGovernanceRecord(record);
      return moveTo(tx, pub, "REJECTED", actor, `security ${record.security.verdict} blocks distribution`, {
        review: { ...reviewBase, decision: "reject" },
        governanceState: record.state,
        securityVerdict: record.security.verdict,
      });
    }
    if (record.state !== "APPROVED") {
      transitionGovernance({ record, next: "APPROVED", reason: note || "network review approved", actor: actor.userId });
    }
    await saveGovernanceRecord(record);
    return moveTo(tx, pub, "APPROVED", actor, `approved: ${note}`, {
      review: { ...reviewBase, decision: "approve" },
      governanceState: record.state,
      securityVerdict: record.security?.verdict ?? null,
    });
  });
}

/* ------------------------------------------------------------------ */
/* 5. publish (APPROVED -> PUBLISHED)                                   */
/* ------------------------------------------------------------------ */

export async function publishPublication(store: NetworkStore, actor: NetworkActor, id: string): Promise<PublicationRecord> {
  const creator = await requireCreator(store, actor);
  const pre = await requirePublication(store, id);
  assertOwns(creator, pre.creatorId);

  const published = await store.transaction(async (tx) => {
    const pub = await requirePublication(tx, id);
    if (pub.state !== "APPROVED") throw new NetworkError("invalid_transition", `publish needs APPROVED (is ${pub.state})`);
    if (hashManifest(pub.manifest) !== pub.manifestHash) {
      throw new NetworkError("immutable", "manifest no longer matches the verified hash");
    }
    const checklist = await buildChecklist(tx, pub);
    const failed = checklist.filter((item) => item.blocking && !item.passed);
    if (failed.length) {
      throw new NetworkError("validation_failed", `publish checklist failed: ${failed.map((i) => i.id).join(",")}`, { checklist });
    }
    const governance = await loadGovernanceRecord(pub.actionId, pub.version);
    if (!governance || governance.state !== "APPROVED" || governance.security?.blocksDistribution) {
      throw new NetworkError("security_blocked", "governance does not allow distribution");
    }
    return moveTo(tx, pub, "PUBLISHED", actor, "published", { checklist, publishedAt: new Date().toISOString() });
  });

  // Registry write happens after the network row commits; failure rolls the state back so Hub and network agree.
  try {
    await publishAction(published.manifest as unknown as ActionManifest);
  } catch (error) {
    await store.transaction(async (tx) => {
      const current = await requirePublication(tx, id);
      await tx.update("publications", id, { state: "APPROVED", publishedAt: null, updatedAt: new Date().toISOString() });
      await writeAudit(tx, {
        actor: { id: actor.userId, role: "creator" },
        event: "publication.registry_failed",
        entityType: "publication",
        entityId: id,
        detail: { from: current.state, message: error instanceof Error ? error.message : "registry write failed" },
      });
    });
    throw new NetworkError("conflict", "Hub registry write failed; publication returned to APPROVED");
  }
  return published;
}

/* ------------------------------------------------------------------ */
/* 6. standing changes after publish                                    */
/* ------------------------------------------------------------------ */

const GOVERNANCE_FOR: Partial<Record<PublicationState, GovernanceState>> = {
  RESTRICTED: "RESTRICTED",
  SUSPENDED: "SUSPENDED",
  DEPRECATED: "DEPRECATED",
  PUBLISHED: "APPROVED",
};

async function syncGovernance(pub: PublicationRecord, next: PublicationState, actor: NetworkActor, reason: string): Promise<string | null> {
  const target = GOVERNANCE_FOR[next];
  if (!target) return null;
  const record = await loadGovernanceRecord(pub.actionId, pub.version);
  if (!record) return null;
  if (record.state !== target) {
    if (!GOVERNANCE_TRANSITIONS[record.state].includes(target)) {
      const via: GovernanceState = "APPROVED";
      if (GOVERNANCE_TRANSITIONS[record.state].includes(via) && GOVERNANCE_TRANSITIONS[via].includes(target)) {
        transitionGovernance({ record, next: via, reason, actor: actor.userId });
      }
    }
    if (GOVERNANCE_TRANSITIONS[record.state].includes(target)) {
      transitionGovernance({ record, next: target, reason, actor: actor.userId });
    }
    await saveGovernanceRecord(record);
  }
  return record.state;
}

export async function changePublicationStanding(
  store: NetworkStore,
  actor: NetworkActor,
  id: string,
  next: "RESTRICTED" | "SUSPENDED" | "DEPRECATED" | "PUBLISHED",
  reason: string,
): Promise<PublicationRecord> {
  const pre = await requirePublication(store, id);
  const privileged = hasRole(actor, "reviewer") || hasRole(actor, "operator");
  if (!privileged) {
    // A creator may only deprecate their own version.
    const creator = await requireCreator(store, actor);
    assertOwns(creator, pre.creatorId);
    if (next !== "DEPRECATED") throw new NetworkError("forbidden", "creators can only deprecate their own versions");
  }
  const cleanReason = cleanText(reason, 300);
  if (!cleanReason) throw new NetworkError("validation_failed", "a reason is required");

  const updated = await store.transaction(async (tx) => {
    const pub = await requirePublication(tx, id);
    const governanceState = await syncGovernance(pub, next, actor, cleanReason);
    return moveTo(tx, pub, next, actor, cleanReason, { governanceState });
  });

  if (next === "SUSPENDED" || next === "DEPRECATED") {
    const all = await listPublications(store, { actionId: updated.actionId });
    const stillLive = all.some((row) => row.state === "PUBLISHED");
    if (!stillLive && (await getAction(updated.actionId))) await setActionDeployment(updated.actionId, "disabled").catch(() => undefined);
  } else if (next === "PUBLISHED" && (await getAction(updated.actionId))) {
    await setActionDeployment(updated.actionId, "published").catch(() => undefined);
  }
  return updated;
}

/** Latest PUBLISHED version of an Action (null when none is live). */
export async function latestPublished(store: NetworkStore, actionId: string): Promise<PublicationRecord | null> {
  const rows = (await listPublications(store, { actionId, state: "PUBLISHED" })).sort((a, b) => compareSemver(b.version, a.version));
  return rows[0] ?? null;
}
