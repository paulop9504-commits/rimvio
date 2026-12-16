import { createHash } from "node:crypto";

import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { assertCurrency, assertMinor } from "@/lib/action-platform/action-network/money";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { LedgerEntry, LedgerKind, ProviderMode } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

/**
 * Double-entry, append-only ledger. Sign convention: debit > 0, credit < 0, every journal sums to 0.
 * Liabilities and revenue therefore carry NEGATIVE balances; `creator_payable:<id>` = -(what we owe the creator).
 */
export const ACCOUNTS = {
  clearing: "clearing",
  processorFees: "processor_fees",
  deductions: "deductions",
  platformRevenue: "platform_revenue",
  platformLoss: "platform_loss",
  payoutClearing: "payout_clearing",
  sales: (creatorId: string, actionId: string) => `sales:${creatorId}:${actionId}`,
  payable: (creatorId: string) => `creator_payable:${creatorId}`,
} as const;

export function isSalesAccount(account: string): boolean {
  return account.startsWith("sales:");
}

export function isPayableAccount(account: string): boolean {
  return account.startsWith("creator_payable:");
}

/** Settlement period of an instant: UTC calendar month. */
export function periodOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new NetworkError("bad_request", "invalid timestamp");
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First instant after the period (exclusive end). */
export function periodEnd(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) throw new NetworkError("bad_request", "period must be YYYY-MM");
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new NetworkError("bad_request", "period must be YYYY-MM");
  return new Date(Date.UTC(year, month, 1)).toISOString();
}

export type JournalLine = {
  account: string;
  amountMinor: number;
  kind: LedgerKind;
  creatorId?: string | null;
  actionId?: string | null;
  refEntryId?: string | null;
  meta?: Record<string, unknown>;
};

export type JournalInput = {
  /** Replaying the same key returns the already-posted entries instead of posting again. */
  key: string;
  currency: string;
  mode: ProviderMode;
  period: string;
  chargeId?: string | null;
  usageId?: string | null;
  lines: JournalLine[];
  createdAt?: string;
};

/**
 * Posts one balanced journal. Must run inside `store.transaction` so a partial journal can never persist
 * (the SQL store additionally enforces the balance with a deferred constraint trigger).
 */
export async function postJournal(tx: NetworkStore, input: JournalInput): Promise<{ posted: boolean; entries: LedgerEntry[] }> {
  const currency = assertCurrency(input.currency);
  if (input.lines.length < 2) throw new NetworkError("validation_failed", "a journal needs at least two lines");
  let total = 0;
  for (const line of input.lines) total += assertMinor(line.amountMinor, `ledger ${line.account}`);
  if (total !== 0) throw new NetworkError("validation_failed", `journal ${input.key} is not balanced (sum=${total})`);

  const existing = await tx.find("ledger", { idempotencyKey: `${input.key}:0` });
  if (existing[0]) {
    const entries = (await tx.find("ledger", { journalId: String(existing[0].journalId) }, { orderBy: "seq" })) as unknown as LedgerEntry[];
    return { posted: false, entries };
  }

  const journalId = `jrn_${createHash("sha256").update(input.key).digest("hex").slice(0, 20)}`;
  const createdAt = input.createdAt ?? new Date().toISOString();
  const entries: LedgerEntry[] = [];
  for (const [seq, line] of input.lines.entries()) {
    const result = await tx.insert("ledger", {
      id: newId("led"),
      journalId,
      seq,
      account: line.account,
      amountMinor: line.amountMinor,
      currency,
      kind: line.kind,
      mode: input.mode,
      chargeId: input.chargeId ?? null,
      usageId: input.usageId ?? null,
      creatorId: line.creatorId ?? null,
      actionId: line.actionId ?? null,
      refEntryId: line.refEntryId ?? null,
      period: input.period,
      idempotencyKey: `${input.key}:${seq}`,
      meta: line.meta ?? {},
      createdAt,
    });
    entries.push(result.row as unknown as LedgerEntry);
  }
  return { posted: true, entries };
}

export async function ledgerEntries(store: NetworkStore, where: Record<string, unknown>): Promise<LedgerEntry[]> {
  return (await store.find("ledger", where, { orderBy: "createdAt" })) as unknown as LedgerEntry[];
}

/** Negation that never yields -0. */
export function negate(value: number): number {
  return value === 0 ? 0 : -value;
}

export function sumEntries(entries: LedgerEntry[], predicate: (entry: LedgerEntry) => boolean = () => true): number {
  let total = 0;
  for (const entry of entries) if (predicate(entry)) total += entry.amountMinor;
  return total;
}

/** What we owe a creator (positive number), derived from the ledger only. */
export async function payableBalance(
  store: NetworkStore,
  input: { creatorId: string; currency: string; mode: ProviderMode },
): Promise<number> {
  const entries = await ledgerEntries(store, { creatorId: input.creatorId, currency: input.currency, mode: input.mode });
  return negate(sumEntries(entries, (entry) => isPayableAccount(entry.account)));
}
