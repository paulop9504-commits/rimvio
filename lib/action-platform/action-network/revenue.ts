import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { requireRole } from "@/lib/action-platform/action-network/actor";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import {
  ACCOUNTS,
  isSalesAccount,
  ledgerEntries,
  negate,
  periodEnd,
  postJournal,
  sumEntries,
} from "@/lib/action-platform/action-network/ledger";
import { BPS_TOTAL, assertCurrency, splitMinor } from "@/lib/action-platform/action-network/money";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { NetworkActor, ProviderMode, SettlementRecord, SplitPolicy } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

/* ---------- configurable, versioned split policy (no built-in default split) ---------- */

export type SplitScope = SplitPolicy["scope"];

export async function setSplitPolicy(
  store: NetworkStore,
  actor: NetworkActor,
  input: { scope: SplitScope; scopeId?: string; creatorBps: number; effectiveFrom?: string },
): Promise<SplitPolicy> {
  requireRole(actor, "operator");
  if (!Number.isInteger(input.creatorBps) || input.creatorBps < 0 || input.creatorBps > BPS_TOTAL) {
    throw new NetworkError("validation_failed", `creatorBps must be an integer between 0 and ${BPS_TOTAL}`);
  }
  const scopeId = input.scope === "global" ? "global" : (input.scopeId ?? "");
  if (!scopeId) throw new NetworkError("bad_request", "scopeId is required for creator/action policies");
  const now = new Date();
  const effectiveFrom = input.effectiveFrom ?? now.toISOString();
  if (Number.isNaN(Date.parse(effectiveFrom))) throw new NetworkError("validation_failed", "invalid effectiveFrom");
  if (Date.parse(effectiveFrom) < now.getTime() - 5_000) {
    throw new NetworkError("validation_failed", "a split policy cannot take effect in the past");
  }
  return store.transaction(async (tx) => {
    const previous = (await tx.find("splitPolicies", { scope: input.scope, scopeId }, { orderBy: "version", desc: true, limit: 1 }))[0];
    const inserted = await tx.insert("splitPolicies", {
      id: newId("spl"),
      scope: input.scope,
      scopeId,
      version: previous ? Number(previous.version) + 1 : 1,
      creatorBps: input.creatorBps,
      platformBps: BPS_TOTAL - input.creatorBps,
      effectiveFrom,
      createdBy: actor.userId,
      createdAt: now.toISOString(),
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "operator" },
      event: "split_policy.set",
      entityType: "split_policy",
      entityId: String(inserted.row.id),
      detail: { scope: input.scope, scopeId, creatorBps: input.creatorBps, effectiveFrom },
    });
    return inserted.row as unknown as SplitPolicy;
  });
}

async function latestPolicy(store: NetworkStore, scope: SplitScope, scopeId: string, at: string): Promise<SplitPolicy | null> {
  const rows = (await store.find("splitPolicies", { scope, scopeId }, { orderBy: "version" })) as unknown as SplitPolicy[];
  const eligible = rows.filter((row) => Date.parse(row.effectiveFrom) <= Date.parse(at));
  return eligible[eligible.length - 1] ?? null;
}

/** action > creator > global. Returns null when nothing applies: settlement then fails closed. */
export async function resolveSplitPolicy(store: NetworkStore, input: { creatorId: string; actionId: string; at: string }): Promise<SplitPolicy | null> {
  return (
    (await latestPolicy(store, "action", input.actionId, input.at)) ??
    (await latestPolicy(store, "creator", input.creatorId, input.at)) ??
    (await latestPolicy(store, "global", "global", input.at))
  );
}

/* ---------- settlement ---------- */

export type SettleInput = {
  creatorId: string;
  actionId: string;
  period: string;
  currency: string;
  mode: ProviderMode;
  /** Settlement run time. Only closed periods can be settled. */
  asOf?: string;
};

export type SettleResult =
  | { status: "settled"; settlement: SettlementRecord }
  | { status: "already_settled"; settlement: SettlementRecord }
  | { status: "held"; reasons: string[] }
  | { status: "nothing_to_settle" };

/** Reasons settlement for a scope must wait. Computed, never deleted: releasing = the reason going away. */
export async function settlementHolds(store: NetworkStore, input: { creatorId: string; actionId: string }): Promise<string[]> {
  const reasons: string[] = [];
  const creator = await store.get("creators", input.creatorId);
  if (!creator) reasons.push("creator_not_found");
  else if (creator.status !== "active") reasons.push(`creator_${String(creator.status).toLowerCase()}`);
  const disputes = await store.find("disputes", { creatorId: input.creatorId, actionId: input.actionId });
  if (disputes.some((row) => row.status === "OPEN" || row.status === "INVESTIGATING")) reasons.push("open_dispute");
  return reasons;
}

/**
 * Net distributable = gross sales - refunds - processor fees - deductions, then split by the policy in force
 * at the end of the period. Fails closed (throws) when no policy exists. A negative net is absorbed by the
 * platform (creator gets 0); it is never charged against the creator.
 */
export async function settleScope(store: NetworkStore, actor: NetworkActor, input: SettleInput): Promise<SettleResult> {
  requireRole(actor, "operator");
  const currency = assertCurrency(input.currency);
  const asOf = input.asOf ?? new Date().toISOString();
  const end = periodEnd(input.period);
  if (Date.parse(asOf) < Date.parse(end)) {
    throw new NetworkError("conflict", `period ${input.period} is still open; it can be settled after ${end}`);
  }

  return store.transaction(async (tx) => {
    const existing = (
      await tx.find("settlements", { creatorId: input.creatorId, actionId: input.actionId, period: input.period, currency, mode: input.mode })
    )[0];
    if (existing) return { status: "already_settled", settlement: existing as unknown as SettlementRecord };

    const entries = await ledgerEntries(tx, {
      creatorId: input.creatorId,
      actionId: input.actionId,
      period: input.period,
      currency,
      mode: input.mode,
    });
    const gross = negate(sumEntries(entries, (e) => e.kind === "capture" && isSalesAccount(e.account)));
    const refunds = sumEntries(entries, (e) => e.kind === "refund" && isSalesAccount(e.account));
    const fees = sumEntries(entries, (e) => e.kind === "processor_fee" && e.account === ACCOUNTS.processorFees);
    const deductions = sumEntries(entries, (e) => e.kind === "deduction" && e.account === ACCOUNTS.deductions);
    if (gross === 0 && refunds === 0 && fees === 0 && deductions === 0) return { status: "nothing_to_settle" };

    const holds = await settlementHolds(tx, input);
    if (holds.length > 0) {
      await writeAudit(tx, {
        actor: { id: actor.userId, role: "operator" },
        event: "settlement.held",
        entityType: "creator",
        entityId: input.creatorId,
        detail: { period: input.period, actionId: input.actionId, reasons: holds },
      });
      return { status: "held", reasons: holds };
    }

    const policy = await resolveSplitPolicy(tx, {
      creatorId: input.creatorId,
      actionId: input.actionId,
      at: new Date(Math.min(Date.parse(asOf), Date.parse(end) - 1)).toISOString(),
    });
    if (!policy) throw new NetworkError("validation_failed", "no split policy is in force; settlement refuses to guess a split");

    const net = gross - refunds - fees - deductions;
    const distributable = Math.max(net, 0);
    const shares = splitMinor(distributable, [
      { id: "creator", bps: policy.creatorBps },
      { id: "platform", bps: policy.platformBps },
    ]);
    const creatorMinor = shares.creator!;
    const platformMinor = shares.platform!;

    const scope = { creatorId: input.creatorId, actionId: input.actionId };
    const lines = [
      { account: ACCOUNTS.sales(input.creatorId, input.actionId), amountMinor: gross - refunds, kind: "settlement_platform" as const, ...scope },
      { account: ACCOUNTS.processorFees, amountMinor: -fees, kind: "settlement_platform" as const, ...scope },
      { account: ACCOUNTS.deductions, amountMinor: -deductions, kind: "settlement_platform" as const, ...scope },
      { account: ACCOUNTS.payable(input.creatorId), amountMinor: -creatorMinor, kind: "settlement_creator" as const, ...scope },
      { account: ACCOUNTS.platformRevenue, amountMinor: -platformMinor, kind: "settlement_platform" as const, ...scope },
    ];
    if (net < 0) lines.push({ account: ACCOUNTS.platformLoss, amountMinor: -net, kind: "settlement_platform" as const, ...scope });
    const journalKey = `settle:${input.creatorId}:${input.actionId}:${input.period}:${currency}:${input.mode}`;
    const nonZero = lines.filter((line) => line.amountMinor !== 0);
    const journal =
      nonZero.length >= 2
        ? await postJournal(tx, { key: journalKey, currency, mode: input.mode, period: input.period, lines: nonZero, createdAt: asOf })
        : null;

    const inserted = await tx.insert("settlements", {
      id: newId("stl"),
      creatorId: input.creatorId,
      actionId: input.actionId,
      period: input.period,
      currency,
      mode: input.mode,
      grossMinor: gross,
      refundsMinor: refunds,
      feesMinor: fees,
      deductionsMinor: deductions,
      netMinor: net,
      creatorMinor,
      platformMinor,
      policyId: policy.id,
      state: "SETTLED",
      holdReason: null,
      journalId: journal?.entries[0]?.journalId ?? null,
      createdAt: asOf,
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "operator" },
      event: "settlement.settled",
      entityType: "settlement",
      entityId: String(inserted.row.id),
      detail: { ...scope, period: input.period, mode: input.mode, net, creatorMinor, platformMinor, policyId: policy.id, policyVersion: policy.version },
    });
    return { status: "settled", settlement: inserted.row as unknown as SettlementRecord };
  });
}

/** Every (creator, action, currency, mode) scope with ledger activity in the period. */
export async function settlePeriod(store: NetworkStore, actor: NetworkActor, input: { period: string; asOf?: string }): Promise<SettleResult[]> {
  requireRole(actor, "operator");
  const entries = await ledgerEntries(store, { period: input.period });
  const scopes = new Map<string, SettleInput>();
  for (const entry of entries) {
    if (!entry.creatorId || !entry.actionId) continue;
    if (!["capture", "refund", "processor_fee", "deduction"].includes(entry.kind)) continue;
    const key = [entry.creatorId, entry.actionId, entry.currency, entry.mode].join("|");
    scopes.set(key, { creatorId: entry.creatorId, actionId: entry.actionId, period: input.period, currency: entry.currency, mode: entry.mode, asOf: input.asOf });
  }
  const results: SettleResult[] = [];
  for (const scope of scopes.values()) results.push(await settleScope(store, actor, scope));
  return results;
}

export async function listSettlements(store: NetworkStore, where: { creatorId?: string; period?: string } = {}): Promise<SettlementRecord[]> {
  const filter: Record<string, unknown> = {};
  if (where.creatorId) filter.creatorId = where.creatorId;
  if (where.period) filter.period = where.period;
  return (await store.find("settlements", filter, { orderBy: "createdAt" })) as unknown as SettlementRecord[];
}

/**
 * Balances split by trust level:
 *   confirmed = live provider money,  estimated = simulated (not real money),  pending = captured but not yet settled.
 */
export type CreatorBalances = {
  currency: string;
  confirmedPayableMinor: number;
  estimatedPayableMinor: number;
  pendingUnsettledMinor: { live: number; simulated: number };
};

export async function creatorBalances(store: NetworkStore, input: { creatorId: string; currency: string }): Promise<CreatorBalances> {
  const entries = await ledgerEntries(store, { creatorId: input.creatorId, currency: input.currency });
  const payable = (mode: ProviderMode) => negate(sumEntries(entries, (e) => e.mode === mode && e.account === ACCOUNTS.payable(input.creatorId)));
  const settledScopes = new Set((await listSettlements(store, { creatorId: input.creatorId })).map((s) => `${s.actionId}|${s.period}|${s.mode}`));
  const pending = (mode: ProviderMode) => {
    const open = entries.filter((e) => e.mode === mode && !settledScopes.has(`${e.actionId}|${e.period}|${e.mode}`));
    const gross = negate(sumEntries(open, (e) => e.kind === "capture" && isSalesAccount(e.account)));
    const refunds = sumEntries(open, (e) => e.kind === "refund" && isSalesAccount(e.account));
    const fees = sumEntries(open, (e) => e.kind === "processor_fee" && e.account === ACCOUNTS.processorFees);
    const deductions = sumEntries(open, (e) => e.kind === "deduction" && e.account === ACCOUNTS.deductions);
    return Math.max(gross - refunds - fees - deductions, 0);
  };
  return {
    currency: input.currency,
    confirmedPayableMinor: payable("live"),
    estimatedPayableMinor: payable("simulated"),
    pendingUnsettledMinor: { live: pending("live"), simulated: pending("simulated") },
  };
}