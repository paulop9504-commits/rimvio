import { hasRole, requireRole } from "@/lib/action-platform/action-network/actor";
import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { paymentProvider } from "@/lib/action-platform/action-network/billing";
import { requireCreator, getCreatorForUser } from "@/lib/action-platform/action-network/creator";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { ACCOUNTS, payableBalance, periodOf, postJournal } from "@/lib/action-platform/action-network/ledger";
import { assertCurrency } from "@/lib/action-platform/action-network/money";
import { listSettlements } from "@/lib/action-platform/action-network/revenue";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { NetworkActor, PayoutRecord, PayoutStatus, ProviderMode } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

/**
 * Payout honesty contract (read this before changing anything):
 *  - This module never moves money. It tracks the payout lifecycle and the ledger effect.
 *  - A payout can only become PAID when (a) it was requested against LIVE (confirmed) balance, (b) a live payment provider
 *    is connected and (c) a provider reference for the real transfer is recorded. The DB CHECK enforces (a)+(c) too.
 *  - Without a live provider the lifecycle stops at APPROVED: the statement says what is owed, nothing more.
 *  - Bank / tax / identity data is never stored here; the provider holds it. `statement` carries ids and amounts only.
 */

export const DEFAULT_PAYOUT_THRESHOLDS_MINOR: Record<string, number> = { KRW: 10_000, USD: 1_000, EUR: 1_000, JPY: 1_000 };

/** Operator-configurable: `RIMVIO_PAYOUT_THRESHOLDS='{"KRW":50000}'` overrides the defaults per currency. */
export function payoutThresholdMinor(currency: string): number | null {
  const table = { ...DEFAULT_PAYOUT_THRESHOLDS_MINOR };
  const raw = process.env.RIMVIO_PAYOUT_THRESHOLDS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "number" && Number.isInteger(value) && value >= 0) table[key.toUpperCase()] = value;
      }
    } catch {
      /* ignore malformed override; defaults stay */
    }
  }
  return table[currency] ?? null;
}

const RESERVING: readonly PayoutStatus[] = ["PENDING", "APPROVED", "PROCESSING", "ON_HOLD"];

function toPayout(row: Record<string, unknown>): PayoutRecord {
  return row as unknown as PayoutRecord;
}

async function requirePayout(store: NetworkStore, id: string): Promise<PayoutRecord> {
  const row = await store.get("payouts", id);
  if (!row) throw new NetworkError("not_found", "payout not found");
  return toPayout(row);
}

export async function reservedMinor(store: NetworkStore, input: { creatorId: string; currency: string; mode: ProviderMode }): Promise<number> {
  const rows = await store.find("payouts", { creatorId: input.creatorId, currency: input.currency, mode: input.mode });
  return rows.map(toPayout).filter((row) => RESERVING.includes(row.status)).reduce((sum, row) => sum + row.amountMinor, 0);
}

export async function payoutHolds(store: NetworkStore, creatorId: string): Promise<string[]> {
  const reasons: string[] = [];
  const creator = await store.get("creators", creatorId);
  if (!creator) reasons.push("creator_not_found");
  else if (creator.status !== "active") reasons.push(`creator_${String(creator.status).toLowerCase()}`);
  const disputes = await store.find("disputes", { creatorId });
  if (disputes.some((row) => row.status === "OPEN" || row.status === "INVESTIGATING")) reasons.push("open_dispute");
  return reasons;
}

export type PayoutEligibility = {
  status: "NOT_ELIGIBLE" | "PENDING" | "ON_HOLD";
  mode: ProviderMode;
  currency: string;
  balanceMinor: number;
  reservedMinor: number;
  availableMinor: number;
  thresholdMinor: number | null;
  reasons: string[];
  /** Whether a real transfer is possible at all in this deployment. */
  providerMode: ProviderMode;
  note: string;
};

export async function payoutEligibility(
  store: NetworkStore,
  input: { creatorId: string; currency: string; mode: ProviderMode },
): Promise<PayoutEligibility> {
  const currency = assertCurrency(input.currency);
  const balance = await payableBalance(store, { creatorId: input.creatorId, currency, mode: input.mode });
  const reserved = await reservedMinor(store, { creatorId: input.creatorId, currency, mode: input.mode });
  const available = Math.max(balance - reserved, 0);
  const threshold = payoutThresholdMinor(currency);
  const reasons: string[] = [];
  if (input.mode === "not_connected") reasons.push("no_payable_balance_without_provider");
  if (threshold === null) reasons.push("no_threshold_configured");
  else if (available < threshold) reasons.push("below_threshold");
  const holds = await payoutHolds(store, input.creatorId);
  const providerMode = paymentProvider().mode;
  const blocking = reasons.length > 0;
  return {
    status: blocking ? "NOT_ELIGIBLE" : holds.length ? "ON_HOLD" : "PENDING",
    mode: input.mode,
    currency,
    balanceMinor: balance,
    reservedMinor: reserved,
    availableMinor: available,
    thresholdMinor: threshold,
    reasons: [...reasons, ...holds],
    providerMode,
    note:
      input.mode === "live"
        ? providerMode === "live"
          ? "Confirmed balance. A payout can be paid once an operator records the provider transfer."
          : "Confirmed balance, but no live payment provider is connected here: a payout stops at approval."
        : "Estimated (simulated) balance. Nothing real is owed or payable; a statement can be produced but no transfer can happen.",
  };
}

async function buildStatement(store: NetworkStore, creatorId: string, currency: string, mode: ProviderMode, amountMinor: number) {
  const settlements = (await listSettlements(store, { creatorId })).filter((row) => row.currency === currency && row.mode === mode);
  return {
    kind: "payout_statement",
    generatedAt: new Date().toISOString(),
    currency,
    mode,
    labelled: mode === "live" ? "confirmed" : "estimated_simulated_not_payable",
    payableBalanceMinor: await payableBalance(store, { creatorId, currency, mode }),
    amountMinor,
    settlementIds: settlements.map((row) => row.id),
    settlements: settlements.map((row) => ({ id: row.id, period: row.period, actionId: row.actionId, creatorMinor: row.creatorMinor })),
    piiNote: "Bank, identity and tax details are held by the payment provider and are not stored by Rimvio.",
  };
}

export type RequestPayoutInput = {
  currency: string;
  mode: ProviderMode;
  /** Defaults to the full available balance. */
  amountMinor?: number;
  idempotencyKey: string;
};

export async function requestPayout(store: NetworkStore, actor: NetworkActor, input: RequestPayoutInput): Promise<PayoutRecord> {
  const creator = await requireCreator(store, actor);
  if (!input.idempotencyKey) throw new NetworkError("bad_request", "payout request requires an idempotencyKey");
  if (input.mode !== "live" && input.mode !== "simulated") throw new NetworkError("validation_failed", "payouts are only possible for live or simulated balances");
  const currency = assertCurrency(input.currency);

  return store.transaction(async (tx) => {
    const prior = (await tx.find("payouts", { idempotencyKey: input.idempotencyKey }))[0];
    if (prior) {
      if (prior.creatorId !== creator.id) throw new NetworkError("forbidden", "idempotency key belongs to another creator");
      return toPayout(prior);
    }
    if (creator.status !== "active") throw new NetworkError("forbidden", `creator is ${creator.status}`);
    const eligibility = await payoutEligibility(tx, { creatorId: creator.id, currency, mode: input.mode });
    if (eligibility.reasons.some((reason) => reason === "below_threshold" || reason === "no_threshold_configured" || reason === "no_payable_balance_without_provider")) {
      throw new NetworkError("validation_failed", `not eligible for payout: ${eligibility.reasons.join(", ")} (available ${eligibility.availableMinor}, threshold ${eligibility.thresholdMinor ?? "n/a"})`);
    }
    const amount = input.amountMinor ?? eligibility.availableMinor;
    if (!Number.isInteger(amount) || amount < 1 || amount > eligibility.availableMinor) {
      throw new NetworkError("validation_failed", `amount must be between 1 and ${eligibility.availableMinor}`);
    }
    if (eligibility.thresholdMinor !== null && amount < eligibility.thresholdMinor) {
      throw new NetworkError("validation_failed", `amount below the minimum payout threshold ${eligibility.thresholdMinor}`);
    }
    const holds = await payoutHolds(tx, creator.id);
    const now = new Date().toISOString();
    const inserted = await tx.insert("payouts", {
      id: newId("pay"),
      creatorId: creator.id,
      currency,
      mode: input.mode,
      status: holds.length ? "ON_HOLD" : "PENDING",
      amountMinor: amount,
      thresholdMinor: eligibility.thresholdMinor ?? 0,
      requestedBy: actor.userId,
      approvedBy: null,
      providerRef: null,
      failureReason: null,
      holdReason: holds.length ? holds.join(",") : null,
      statement: await buildStatement(tx, creator.id, currency, input.mode, amount),
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "creator" },
      event: "payout.requested",
      entityType: "payout",
      entityId: String(inserted.row.id),
      detail: { amountMinor: amount, currency, mode: input.mode, holds },
    });
    return toPayout(inserted.row);
  });
}

export async function approvePayout(store: NetworkStore, actor: NetworkActor, id: string): Promise<PayoutRecord> {
  requireRole(actor, "operator");
  return store.transaction(async (tx) => {
    const payout = await requirePayout(tx, id);
    if (payout.status === "APPROVED") return payout;
    if (payout.status !== "PENDING") throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
    const creator = await tx.get("creators", payout.creatorId);
    if (creator && creator.userId === actor.userId) throw new NetworkError("forbidden", "operators cannot approve their own payout");
    const holds = await payoutHolds(tx, payout.creatorId);
    const now = new Date().toISOString();
    if (holds.length) {
      const row = await tx.update("payouts", id, { status: "ON_HOLD", holdReason: holds.join(","), updatedAt: now });
      await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.held", entityType: "payout", entityId: id, detail: { holds } });
      return toPayout(row);
    }
    const balance = await payableBalance(tx, { creatorId: payout.creatorId, currency: payout.currency, mode: payout.mode });
    if (balance < payout.amountMinor) throw new NetworkError("conflict", "payable balance dropped below the requested amount (refund/adjustment); request again");
    const row = await tx.update("payouts", id, { status: "APPROVED", approvedBy: actor.userId, holdReason: null, updatedAt: now });
    await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.approved", entityType: "payout", entityId: id, detail: { mode: payout.mode } });
    return toPayout(row);
  });
}

export async function placePayoutOnHold(store: NetworkStore, actor: NetworkActor, id: string, reason: string): Promise<PayoutRecord> {
  requireRole(actor, "operator");
  const text = reason.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 500);
  if (!text) throw new NetworkError("validation_failed", "a hold reason is required");
  return store.transaction(async (tx) => {
    const payout = await requirePayout(tx, id);
    if (!["PENDING", "APPROVED"].includes(payout.status)) throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
    const row = await tx.update("payouts", id, { status: "ON_HOLD", holdReason: text, updatedAt: new Date().toISOString() });
    await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.held", entityType: "payout", entityId: id, detail: { reason: text } });
    return toPayout(row);
  });
}

export async function releasePayoutHold(store: NetworkStore, actor: NetworkActor, id: string): Promise<PayoutRecord> {
  requireRole(actor, "operator");
  return store.transaction(async (tx) => {
    const payout = await requirePayout(tx, id);
    if (payout.status !== "ON_HOLD") throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
    const holds = await payoutHolds(tx, payout.creatorId);
    if (holds.length) throw new NetworkError("conflict", `still on hold: ${holds.join(", ")}`);
    const row = await tx.update("payouts", id, { status: "PENDING", holdReason: null, updatedAt: new Date().toISOString() });
    await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.released", entityType: "payout", entityId: id });
    return toPayout(row);
  });
}

/** Operator marks the transfer as handed to the provider. Requires a live provider; otherwise it fails closed. */
export async function markPayoutProcessing(store: NetworkStore, actor: NetworkActor, id: string): Promise<PayoutRecord> {
  requireRole(actor, "operator");
  const payout = await requirePayout(store, id);
  if (payout.status === "PROCESSING") return payout;
  if (payout.status !== "APPROVED") throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
  if (payout.mode !== "live") throw new NetworkError("provider_not_connected", "simulated payouts cannot be processed: nothing real is owed");
  if (paymentProvider().mode !== "live") throw new NetworkError("provider_not_connected", "no live payment provider is connected: payout stays APPROVED");
  return store.transaction(async (tx) => {
    const row = await tx.update("payouts", id, { status: "PROCESSING", updatedAt: new Date().toISOString() });
    await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.processing", entityType: "payout", entityId: id });
    return toPayout(row);
  });
}

export type RecordPayoutResultInput = { outcome: "paid"; providerRef: string } | { outcome: "failed"; failureReason: string };

/**
 * Records the OUTCOME of a transfer that happened (or failed) at the provider. PAID posts the payout journal
 * (creator_payable debit / payout_clearing credit) and requires live mode + live provider + provider reference.
 */
export async function recordPayoutResult(store: NetworkStore, actor: NetworkActor, id: string, input: RecordPayoutResultInput): Promise<PayoutRecord> {
  requireRole(actor, "operator");
  if (input.outcome === "paid") {
    const providerRef = input.providerRef?.trim();
    if (!providerRef) throw new NetworkError("validation_failed", "providerRef (the real transfer id) is required to record PAID");
    const pre = await requirePayout(store, id);
    if (pre.status === "PAID") return pre;
    if (pre.mode !== "live") throw new NetworkError("provider_not_connected", "only live payouts can be PAID; simulated payouts never become PAID");
    if (paymentProvider().mode !== "live") throw new NetworkError("provider_not_connected", "no live payment provider is connected: cannot record PAID");
    return store.transaction(async (tx) => {
      const payout = await requirePayout(tx, id);
      if (payout.status !== "PROCESSING" && payout.status !== "APPROVED") throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
      const balance = await payableBalance(tx, { creatorId: payout.creatorId, currency: payout.currency, mode: "live" });
      if (balance < payout.amountMinor) throw new NetworkError("conflict", "payable balance is lower than the payout amount");
      const now = new Date().toISOString();
      await postJournal(tx, {
        key: `payout:${payout.id}`,
        currency: payout.currency,
        mode: "live",
        period: periodOf(now),
        createdAt: now,
        lines: [
          { account: ACCOUNTS.payable(payout.creatorId), amountMinor: payout.amountMinor, kind: "payout", creatorId: payout.creatorId, meta: { payoutId: payout.id, providerRef } },
          { account: ACCOUNTS.payoutClearing, amountMinor: -payout.amountMinor, kind: "payout", creatorId: payout.creatorId, meta: { payoutId: payout.id, providerRef } },
        ],
      });
      const row = await tx.update("payouts", id, { status: "PAID", providerRef, failureReason: null, updatedAt: now });
      await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.paid", entityType: "payout", entityId: id, detail: { providerRef } });
      return toPayout(row);
    });
  }

  const reason = input.failureReason?.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 500);
  if (!reason) throw new NetworkError("validation_failed", "failureReason is required");
  return store.transaction(async (tx) => {
    const payout = await requirePayout(tx, id);
    if (payout.status === "FAILED") return payout;
    if (payout.status !== "PROCESSING" && payout.status !== "APPROVED") throw new NetworkError("invalid_transition", `payout is ${payout.status}`);
    const row = await tx.update("payouts", id, { status: "FAILED", failureReason: reason, updatedAt: new Date().toISOString() });
    await writeAudit(tx, { actor: { id: actor.userId, role: "operator" }, event: "payout.failed", entityType: "payout", entityId: id, detail: { reason } });
    return toPayout(row);
  });
}

/** A creator sees only their own payouts; operators see all. */
export async function listPayouts(store: NetworkStore, actor: NetworkActor): Promise<PayoutRecord[]> {
  const rows = (await store.find("payouts", {}, { orderBy: "createdAt", desc: true })).map(toPayout);
  if (hasRole(actor, "operator")) return rows;
  const creator = await getCreatorForUser(store, actor.userId);
  return creator ? rows.filter((row) => row.creatorId === creator.id) : [];
}

export async function payoutStatement(store: NetworkStore, actor: NetworkActor, id: string): Promise<Record<string, unknown>> {
  const payout = await requirePayout(store, id);
  if (!hasRole(actor, "operator")) {
    const creator = await getCreatorForUser(store, actor.userId);
    if (!creator || creator.id !== payout.creatorId) throw new NetworkError("forbidden", "not your payout");
  }
  return { payoutId: payout.id, status: payout.status, mode: payout.mode, providerRef: payout.providerRef, holdReason: payout.holdReason, failureReason: payout.failureReason, ...payout.statement };
}
