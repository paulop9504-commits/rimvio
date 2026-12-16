import { requireCreator } from "@/lib/action-platform/action-network/creator";
import { ledgerEntries } from "@/lib/action-platform/action-network/ledger";
import { listPublications } from "@/lib/action-platform/action-network/publishing";
import { listSettlements, summarizeEntries } from "@/lib/action-platform/action-network/revenue";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type {
  ChargeRecord,
  NetworkActor,
  PayoutRecord,
  ProviderMode,
  PublicationRecord,
  UsageEvent,
} from "@/lib/action-platform/action-network/types";
import { loadGovernanceRecord } from "@/lib/action-platform/action-trust/store";

export type VersionStats = {
  version: string;
  state: string;
  runs: number;
  succeeded: number;
  verified: number;
  successRate: number | null;
  verifyRate: number | null;
  billableRuns: number;
  /** captured - refunded, in minor units, per currency. */
  netRevenueMinor: Record<string, number>;
};

export type ActionStats = {
  actionId: string;
  runs: number;
  successRate: number | null;
  verifyRate: number | null;
  /** Count only. Consumer identities are never exposed to creators. */
  uniqueUsers: number;
  versions: VersionStats[];
  trend: Array<{ day: string; runs: number; billableRuns: number; netRevenueMinor: Record<string, number> }>;
  trust: { score: number; change: number | null; sampleSize: number; note: string } | null;
};

export type RevenueBucket = {
  currency: string;
  mode: ProviderMode;
  /** simulated money is only ever an estimate; only live (provider-confirmed) money is confirmed. */
  confidence: "estimated" | "confirmed";
  grossMinor: number;
  refundsMinor: number;
  feesMinor: number;
  netMinor: number;
  settledCreatorMinor: number;
  payableMinor: number;
  unsettledNetMinor: number;
};

export type CreatorDashboard = {
  creator: { id: string; displayName: string; status: string };
  generatedAt: string;
  totals: { runs: number; successRate: number | null; verifyRate: number | null; uniqueUsers: number; billableRuns: number };
  actions: ActionStats[];
  revenue: RevenueBucket[];
  payouts: { paidMinor: Record<string, number>; pendingMinor: Record<string, number> };
  notes: string[];
};

function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10_000) / 10_000;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

function addTo(map: Record<string, number>, currency: string, value: number): void {
  map[currency] = (map[currency] ?? 0) + value;
}

/**
 * Real numbers from the Phase 14 tables for the signed-in creator only. The creator is derived from the actor,
 * never from a parameter, so there is no way to ask for someone else's dashboard.
 */
export async function creatorDashboard(
  store: NetworkStore,
  actor: NetworkActor,
  options: { days?: number; now?: string } = {},
): Promise<CreatorDashboard> {
  const creator = await requireCreator(store, actor);
  const now = options.now ?? new Date().toISOString();
  const days = Math.min(Math.max(options.days ?? 30, 1), 365);
  const since = new Date(Date.parse(now) - days * 86_400_000).toISOString();

  const usage = (await store.find("usageEvents", { creatorId: creator.id }, { orderBy: "createdAt" })) as unknown as UsageEvent[];
  const charges = (await store.find("charges", { creatorId: creator.id })) as unknown as ChargeRecord[];
  const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
  const pubs = await listPublications(store, { creatorId: creator.id });
  const runsOnly = usage.filter((event) => event.execStatus !== "blocked");

  const netOf = (event: UsageEvent): number => {
    const charge = event.chargeId ? chargeById.get(event.chargeId) : undefined;
    return charge ? charge.capturedMinor - charge.refundedMinor : 0;
  };

  const actionIds = [...new Set(pubs.map((pub) => pub.actionId))];
  const actions: ActionStats[] = [];
  for (const actionId of actionIds) {
    const mine = runsOnly.filter((event) => event.actionId === actionId);
    const versionsOf = pubs.filter((pub) => pub.actionId === actionId).sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }));
    const versions: VersionStats[] = versionsOf.map((pub: PublicationRecord) => {
      const rows = mine.filter((event) => event.actionVersion === pub.version);
      const revenue: Record<string, number> = {};
      for (const row of rows) if (row.billable) addTo(revenue, row.currency, netOf(row));
      return {
        version: pub.version,
        state: pub.state,
        runs: rows.length,
        succeeded: rows.filter((row) => row.execStatus === "succeeded").length,
        verified: rows.filter((row) => row.verifyStatus === "verified").length,
        successRate: rate(rows.filter((row) => row.execStatus === "succeeded").length, rows.length),
        verifyRate: rate(rows.filter((row) => row.verifyStatus === "verified").length, rows.length),
        billableRuns: rows.filter((row) => row.billable).length,
        netRevenueMinor: revenue,
      };
    });

    const trendMap = new Map<string, { runs: number; billableRuns: number; netRevenueMinor: Record<string, number> }>();
    for (const row of mine) {
      if (row.createdAt < since) continue;
      const bucket = trendMap.get(dayOf(row.createdAt)) ?? { runs: 0, billableRuns: 0, netRevenueMinor: {} };
      bucket.runs += 1;
      if (row.billable) {
        bucket.billableRuns += 1;
        addTo(bucket.netRevenueMinor, row.currency, netOf(row));
      }
      trendMap.set(dayOf(row.createdAt), bucket);
    }

    const latest = versionsOf[versionsOf.length - 1];
    const governance = latest ? await loadGovernanceRecord(actionId, latest.version) : null;
    const history = governance?.trust?.history ?? [];
    actions.push({
      actionId,
      runs: mine.length,
      successRate: rate(mine.filter((row) => row.execStatus === "succeeded").length, mine.length),
      verifyRate: rate(mine.filter((row) => row.verifyStatus === "verified").length, mine.length),
      uniqueUsers: new Set(mine.map((row) => row.userId)).size,
      versions,
      trend: [...trendMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, ...value })),
      trust: governance?.trust
        ? {
            score: governance.trust.score,
            change: history.length >= 2 ? governance.trust.score - history[0]!.score : null,
            sampleSize: governance.trust.sampleSize,
            note: "Quality indicator, not a safety certificate.",
          }
        : null,
    });
  }

  const entries = await ledgerEntries(store, { creatorId: creator.id });
  const settlements = await listSettlements(store, { creatorId: creator.id });
  const settledScopes = new Set(settlements.map((row) => `${row.actionId}|${row.period}|${row.currency}|${row.mode}`));
  const groups = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = `${entry.currency}|${entry.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const revenue: RevenueBucket[] = [];
  for (const [key, group] of groups) {
    const [currency, mode] = key.split("|") as [string, ProviderMode];
    const open = group.filter((entry) => !settledScopes.has(`${entry.actionId}|${entry.period}|${entry.currency}|${entry.mode}`));
    const all = summarizeEntries(group);
    const pending = summarizeEntries(open);
    const settled = settlements.filter((row) => row.currency === currency && row.mode === mode);
    const payable = -group.filter((entry) => entry.account === `creator_payable:${creator.id}`).reduce((sum, entry) => sum + entry.amountMinor, 0);
    revenue.push({
      currency,
      mode,
      confidence: mode === "live" ? "confirmed" : "estimated",
      grossMinor: all.gross,
      refundsMinor: charges.filter((c) => c.currency === currency && c.providerMode === mode).reduce((sum, c) => sum + c.refundedMinor, 0),
      feesMinor: all.fees,
      netMinor: all.gross - all.refunds - all.fees - all.deductions,
      settledCreatorMinor: settled.reduce((sum, row) => sum + row.creatorMinor, 0),
      payableMinor: payable === 0 ? 0 : payable,
      unsettledNetMinor: Math.max(pending.gross - pending.refunds - pending.fees - pending.deductions, 0),
    });
  }
  revenue.sort((a, b) => `${a.currency}${a.mode}`.localeCompare(`${b.currency}${b.mode}`));

  const payoutRows = (await store.find("payouts", { creatorId: creator.id })) as unknown as PayoutRecord[];
  const paidMinor: Record<string, number> = {};
  const pendingMinor: Record<string, number> = {};
  for (const payout of payoutRows) {
    if (payout.status === "PAID" && payout.mode === "live") addTo(paidMinor, payout.currency, payout.amountMinor);
    else if (["PENDING", "APPROVED", "PROCESSING", "ON_HOLD"].includes(payout.status)) addTo(pendingMinor, payout.currency, payout.amountMinor);
  }

  const notes: string[] = [];
  if (revenue.some((bucket) => bucket.mode === "simulated")) notes.push("Some revenue comes from a SIMULATED provider: it is an estimate, not money.");
  if (!revenue.some((bucket) => bucket.mode === "live")) notes.push("No provider-confirmed (live) revenue exists yet.");

  return {
    creator: { id: creator.id, displayName: creator.displayName, status: creator.status },
    generatedAt: now,
    totals: {
      runs: runsOnly.length,
      successRate: rate(runsOnly.filter((row) => row.execStatus === "succeeded").length, runsOnly.length),
      verifyRate: rate(runsOnly.filter((row) => row.verifyStatus === "verified").length, runsOnly.length),
      uniqueUsers: new Set(runsOnly.map((row) => row.userId)).size,
      billableRuns: runsOnly.filter((row) => row.billable).length,
    },
    actions,
    revenue,
    payouts: { paidMinor, pendingMinor },
    notes,
  };
}
