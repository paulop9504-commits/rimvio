import { hasRole, requireRole } from "@/lib/action-platform/action-network/actor";
import { listAudit, writeAudit } from "@/lib/action-platform/action-network/audit";
import { getCreatorForUser } from "@/lib/action-platform/action-network/creator";
import { paymentProvider, refundCharge } from "@/lib/action-platform/action-network/billing";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { changePublicationStanding, findPublication, listPublications } from "@/lib/action-platform/action-network/publishing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import {
  DISPUTE_TYPES,
  type ChargeRecord,
  type DisputeRecord,
  type DisputeType,
  type NetworkActor,
  type UsageEvent,
} from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";
import { readExecution } from "@/lib/action-platform/runtime";

const CONSUMER_TYPES: readonly DisputeType[] = ["FAILED_RUN", "QUALITY", "VERIFICATION_ERROR", "WRONG_BILLING", "DUPLICATE_BILLING"];
const OPEN: readonly string[] = ["OPEN", "INVESTIGATING"];

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function toDispute(row: Record<string, unknown>): DisputeRecord {
  return row as unknown as DisputeRecord;
}

export type FileDisputeInput = {
  type: DisputeType;
  usageId?: string | null;
  chargeId?: string | null;
  executionId?: string | null;
  /** Required for IP_CLAIM / LICENSE_VIOLATION / SECURITY, which do not need to have used the Action. */
  actionId?: string | null;
  description: string;
  evidenceRefs?: string[];
};

/**
 * Anyone signed in can raise a dispute; what they can attach depends on what they own. Consumer disputes (failed run,
 * wrong billing, ...) must point at the filer's own usage/charge/execution. Evidence is linked, never copied or deleted.
 */
export async function fileDispute(store: NetworkStore, actor: NetworkActor, input: FileDisputeInput): Promise<DisputeRecord> {
  if (!DISPUTE_TYPES.includes(input.type)) throw new NetworkError("bad_request", "unknown dispute type");
  const description = clean(input.description, 2_000);
  if (description.length < 10) throw new NetworkError("validation_failed", "describe the problem in at least 10 characters");

  let usage: UsageEvent | null = null;
  let charge: ChargeRecord | null = null;
  if (input.usageId) usage = (await store.get("usageEvents", input.usageId)) as unknown as UsageEvent | null;
  if (input.chargeId) charge = (await store.get("charges", input.chargeId)) as unknown as ChargeRecord | null;
  if (!usage && charge) usage = (await store.get("usageEvents", charge.usageId)) as unknown as UsageEvent | null;
  if (!usage && input.executionId) {
    usage = ((await store.find("usageEvents", { executionId: input.executionId }))[0] ?? null) as unknown as UsageEvent | null;
  }
  if (!charge && usage?.chargeId) charge = (await store.get("charges", usage.chargeId)) as unknown as ChargeRecord | null;
  if (input.usageId && !usage) throw new NetworkError("not_found", "usage not found");
  if (input.chargeId && !charge) throw new NetworkError("not_found", "charge not found");

  let actionId: string | null = usage?.actionId ?? charge?.actionId ?? (clean(input.actionId, 120) || null);
  let creatorId: string | null = usage?.creatorId ?? charge?.creatorId ?? null;
  if (CONSUMER_TYPES.includes(input.type)) {
    if (!usage && !charge) throw new NetworkError("validation_failed", "this dispute type must reference your usage, charge or execution");
    const ownerId = usage?.userId ?? charge?.userId;
    if (ownerId !== actor.userId) throw new NetworkError("forbidden", "you can only dispute your own runs and charges");
  } else {
    if (!actionId) throw new NetworkError("validation_failed", "actionId is required for this dispute type");
    if (!creatorId) {
      const pub = (await listPublications(store, { actionId }))[0];
      creatorId = pub?.creatorId ?? null;
      if (!pub) throw new NetworkError("not_found", "no such Action on the network");
    }
  }
  if (input.executionId) {
    const exec = await readExecution(input.executionId);
    if (!exec) throw new NetworkError("validation_failed", "executionId does not match a recorded execution");
  }
  actionId = actionId || null;

  const evidence = [...new Set([...(input.evidenceRefs ?? []), ...(input.executionId ? [`execution:${input.executionId}`] : [])])]
    .map((ref) => clean(ref, 200))
    .filter(Boolean)
    .slice(0, 20);

  return store.transaction(async (tx) => {
    const existing = (await tx.find("disputes", { filedBy: actor.userId, type: input.type, usageId: usage?.id ?? null, actionId }))
      .map(toDispute)
      .find((row) => OPEN.includes(row.status));
    if (existing) return existing;
    const now = new Date().toISOString();
    const inserted = await tx.insert("disputes", {
      id: newId("dsp"),
      type: input.type,
      status: "OPEN",
      filedBy: actor.userId,
      usageId: usage?.id ?? null,
      chargeId: charge?.id ?? null,
      executionId: input.executionId ?? usage?.executionId ?? null,
      creatorId,
      actionId,
      evidenceRefs: evidence,
      description,
      resolution: null,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "user" },
      event: "dispute.filed",
      entityType: "dispute",
      entityId: String(inserted.row.id),
      detail: { type: input.type, usageId: usage?.id ?? null, chargeId: charge?.id ?? null, actionId, evidenceCount: evidence.length },
    });
    return toDispute(inserted.row);
  });
}

/** Investigation log entry. Append-only: notes are audit rows and can never be edited or removed. */
export async function addDisputeNote(store: NetworkStore, actor: NetworkActor, id: string, note: string): Promise<DisputeRecord> {
  if (!hasRole(actor, "operator") && !hasRole(actor, "reviewer")) throw new NetworkError("forbidden", "only reviewers or operators can investigate disputes");
  const text = clean(note, 1_000);
  if (!text) throw new NetworkError("validation_failed", "a note is required");
  return store.transaction(async (tx) => {
    const dispute = toDispute((await tx.get("disputes", id)) ?? (() => { throw new NetworkError("not_found", "dispute not found"); })());
    if (!OPEN.includes(dispute.status)) throw new NetworkError("invalid_transition", `dispute is ${dispute.status}`);
    const row = await tx.update("disputes", id, { status: "INVESTIGATING", updatedAt: new Date().toISOString() });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: hasRole(actor, "operator") ? "operator" : "reviewer" },
      event: "dispute.note",
      entityType: "dispute",
      entityId: id,
      detail: { note: text },
    });
    return toDispute(row);
  });
}

export type ResolveInput = {
  outcome: "refund" | "no_action" | "reject" | "restrict";
  note: string;
  /** Minor units; for outcome "refund" (and optionally "restrict"). Defaults to the whole remaining refundable amount. */
  refundMinor?: number;
  /** For "restrict": the standing to apply to the disputed Action version. */
  standing?: "RESTRICTED" | "SUSPENDED";
};

/**
 * Operator resolution. A refund is a NEW ledger journal referencing the original capture; a restriction goes through
 * the same publication/governance transition as any other standing change. Evidence, usage, charges and ledger rows
 * stay exactly as they were.
 */
export async function resolveDispute(store: NetworkStore, actor: NetworkActor, id: string, input: ResolveInput): Promise<DisputeRecord> {
  requireRole(actor, "operator");
  const note = clean(input.note, 1_000);
  if (!note) throw new NetworkError("validation_failed", "a resolution note is required");
  const dispute0 = toDispute((await store.get("disputes", id)) ?? (() => { throw new NetworkError("not_found", "dispute not found"); })());
  if (!OPEN.includes(dispute0.status)) throw new NetworkError("invalid_transition", `dispute already ${dispute0.status}`);

  let refundedMinor = 0;
  const adjustmentEntryIds: string[] = [];
  const wantsRefund = input.outcome === "refund" || (input.outcome === "restrict" && (input.refundMinor ?? 0) > 0);
  if (wantsRefund) {
    if (!dispute0.chargeId) throw new NetworkError("validation_failed", "this dispute has no charge to refund");
    const charge = (await store.get("charges", dispute0.chargeId)) as unknown as ChargeRecord | null;
    if (!charge) throw new NetworkError("not_found", "charge not found");
    const refundable = charge.capturedMinor - charge.refundedMinor;
    const amount = input.refundMinor ?? refundable;
    const result = await refundCharge(store, paymentProvider(), {
      chargeId: charge.id,
      amountMinor: amount,
      reason: `dispute ${dispute0.id}: ${note}`,
      idempotencyKey: `dispute:${dispute0.id}`,
      actorId: actor.userId,
    });
    refundedMinor = amount;
    adjustmentEntryIds.push(...result.entries.map((entry) => entry.id));
  }

  let restricted: string | null = null;
  if (input.outcome === "restrict") {
    if (!dispute0.actionId) throw new NetworkError("validation_failed", "dispute has no Action to restrict");
    const usage = dispute0.usageId ? ((await store.get("usageEvents", dispute0.usageId)) as unknown as UsageEvent | null) : null;
    const pubs = await listPublications(store, { actionId: dispute0.actionId });
    const target = (usage ? await findPublication(store, dispute0.actionId, usage.actionVersion) : null) ?? pubs.find((row) => row.state === "PUBLISHED") ?? null;
    if (!target) throw new NetworkError("not_found", "no publication to restrict");
    await changePublicationStanding(store, actor, target.id, input.standing ?? "RESTRICTED", `dispute ${dispute0.id}: ${note}`);
    restricted = `${target.version}:${input.standing ?? "RESTRICTED"}`;
  }

  const status = input.outcome === "reject" ? "REJECTED" : input.outcome === "no_action" ? "RESOLVED_NO_ACTION" : input.outcome === "restrict" ? "RESOLVED_RESTRICTED" : "RESOLVED_REFUND";
  return store.transaction(async (tx) => {
    const now = new Date().toISOString();
    const row = await tx.update("disputes", id, {
      status,
      resolution: { by: actor.userId, note, refundMinor: refundedMinor, adjustmentEntryIds, at: now },
      updatedAt: now,
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "operator" },
      event: "dispute.resolved",
      entityType: "dispute",
      entityId: id,
      detail: { outcome: input.outcome, status, refundedMinor, restricted, note },
    });
    return toDispute(row);
  });
}

export type DisputeView = Omit<DisputeRecord, "filedBy"> & { filedBy: string | null; investigation: Array<{ at: string; actor: string; event: string; note: string | null }> };

/**
 * Role-scoped read: operators see everything incl. the investigation log; a filer sees their own disputes; a creator
 * sees disputes about their own Actions without the filer's identity and without internal notes.
 */
export async function listDisputes(store: NetworkStore, actor: NetworkActor): Promise<DisputeView[]> {
  const operator = hasRole(actor, "operator") || hasRole(actor, "reviewer");
  const all = (await store.find("disputes", {}, { orderBy: "createdAt", desc: true })).map(toDispute);
  const creator = await getCreatorForUser(store, actor.userId);
  const visible = all.filter((row) => operator || row.filedBy === actor.userId || (creator && row.creatorId === creator.id));
  const out: DisputeView[] = [];
  for (const row of visible) {
    const own = row.filedBy === actor.userId;
    const log = operator ? (await listAudit(store, "dispute", row.id)).map((entry) => ({
      at: String(entry.at),
      actor: String(entry.actorId),
      event: String(entry.event),
      note: typeof (entry.detail as Record<string, unknown>)?.note === "string" ? String((entry.detail as Record<string, unknown>).note) : null,
    })) : [];
    out.push({ ...row, filedBy: operator || own ? row.filedBy : null, investigation: log });
  }
  return out;
}
