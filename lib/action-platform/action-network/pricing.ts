import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { assertOwns, requireCreator } from "@/lib/action-platform/action-network/creator";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { assertCurrency, assertNonNegativeMinor, formatMinor } from "@/lib/action-platform/action-network/money";
import { listPublications } from "@/lib/action-platform/action-network/publishing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { NetworkActor, PricePlan, PriceUnit } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

const UNITS: readonly PriceUnit[] = ["per_execution", "per_month", "flat"];

function toPlan(row: Record<string, unknown>): PricePlan {
  return row as unknown as PricePlan;
}

export type SetPriceInput = {
  actionId: string;
  currency: string;
  unit: PriceUnit;
  amountMinor: number;
  minMinor?: number;
  maxMinor?: number;
  effectiveFrom?: string;
};

/**
 * Creator-only. Every call creates a NEW price version; old versions are never edited, so executions
 * that ran under v1 keep pointing at v1 after v2 takes effect. Agents and consumers have no write path here.
 */
export async function setPrice(store: NetworkStore, actor: NetworkActor, input: SetPriceInput): Promise<PricePlan> {
  const creator = await requireCreator(store, actor);
  const currency = assertCurrency(input.currency);
  if (!UNITS.includes(input.unit)) throw new NetworkError("bad_request", "invalid price unit");
  const amountMinor = assertNonNegativeMinor(input.amountMinor, "amountMinor");
  const minMinor = assertNonNegativeMinor(input.minMinor ?? amountMinor, "minMinor");
  const maxMinor = assertNonNegativeMinor(input.maxMinor ?? amountMinor, "maxMinor");
  if (!(minMinor <= amountMinor && amountMinor <= maxMinor)) {
    throw new NetworkError("validation_failed", "price must satisfy min <= amount <= max");
  }
  const now = new Date();
  const effectiveFrom = input.effectiveFrom ?? now.toISOString();
  if (Number.isNaN(Date.parse(effectiveFrom))) throw new NetworkError("validation_failed", "invalid effectiveFrom");
  if (Date.parse(effectiveFrom) < now.getTime() - 5_000) {
    throw new NetworkError("validation_failed", "a price cannot take effect in the past");
  }

  return store.transaction(async (tx) => {
    const pubs = await listPublications(tx, { actionId: input.actionId });
    if (pubs.length === 0) throw new NetworkError("not_found", "no publication exists for this Action");
    assertOwns(creator, pubs[0]!.creatorId);

    const licenses = await tx.find("licenses", { actionId: input.actionId });
    const paid = licenses.some((row) => ["PAID_PER_EXECUTION", "SUBSCRIPTION", "ENTERPRISE_LICENSE"].includes(String(row.kind)));
    if (!paid) throw new NetworkError("validation_failed", "define a paid license before setting a price");

    const previous = (await tx.find("pricePlans", { actionId: input.actionId }, { orderBy: "priceVersion", desc: true, limit: 1 }))[0];
    const result = await tx.insert("pricePlans", {
      id: newId("prc"),
      actionId: input.actionId,
      creatorId: creator.id,
      priceVersion: previous ? Number(previous.priceVersion) + 1 : 1,
      currency,
      unit: input.unit,
      amountMinor,
      minMinor,
      maxMinor,
      effectiveFrom,
      supersedesId: previous ? String(previous.id) : null,
      createdAt: now.toISOString(),
    });
    await writeAudit(tx, {
      actor: { id: actor.userId, role: "creator" },
      event: "price.set",
      entityType: "price_plan",
      entityId: String(result.row.id),
      detail: { actionId: input.actionId, priceVersion: result.row.priceVersion, amountMinor, currency },
    });
    return toPlan(result.row);
  });
}

export async function getPricePlan(store: NetworkStore, id: string): Promise<PricePlan | null> {
  const row = await store.get("pricePlans", id);
  return row ? toPlan(row) : null;
}

export async function listPricePlans(store: NetworkStore, actionId: string): Promise<PricePlan[]> {
  return (await store.find("pricePlans", { actionId }, { orderBy: "priceVersion" })).map(toPlan);
}

/** Price plan in force at `at` (latest version whose effectiveFrom has passed). */
export async function activePrice(store: NetworkStore, actionId: string, at: string = new Date().toISOString()): Promise<PricePlan | null> {
  const plans = (await listPricePlans(store, actionId)).filter((plan) => Date.parse(plan.effectiveFrom) <= Date.parse(at));
  return plans[plans.length - 1] ?? null;
}

export type Quote = {
  free: boolean;
  pricePlanId: string | null;
  priceVersion: number | null;
  currency: string | null;
  unit: PriceUnit | null;
  unitAmountMinor: number;
  quantity: number;
  /** Total charged if the run is billable. */
  amountMinor: number;
  /** Cost range shown before approval. */
  minMinor: number;
  maxMinor: number;
  display: string;
};

/** Server-computed quote. Callers cannot pass a price. */
export async function quoteFor(store: NetworkStore, input: { actionId: string; quantity?: number; at?: string }): Promise<Quote> {
  const quantity = input.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) throw new NetworkError("bad_request", "quantity must be a positive integer");
  const plan = await activePrice(store, input.actionId, input.at);
  if (!plan || plan.amountMinor === 0) {
    return {
      free: true,
      pricePlanId: plan?.id ?? null,
      priceVersion: plan?.priceVersion ?? null,
      currency: plan?.currency ?? null,
      unit: plan?.unit ?? null,
      unitAmountMinor: 0,
      quantity,
      amountMinor: 0,
      minMinor: 0,
      maxMinor: 0,
      display: "free",
    };
  }
  return {
    free: false,
    pricePlanId: plan.id,
    priceVersion: plan.priceVersion,
    currency: plan.currency,
    unit: plan.unit,
    unitAmountMinor: plan.amountMinor,
    quantity,
    amountMinor: plan.amountMinor * quantity,
    minMinor: plan.minMinor * quantity,
    maxMinor: plan.maxMinor * quantity,
    display:
      plan.minMinor === plan.maxMinor
        ? formatMinor(plan.amountMinor * quantity, plan.currency)
        : `${formatMinor(plan.minMinor * quantity, plan.currency)} ~ ${formatMinor(plan.maxMinor * quantity, plan.currency)}`,
  };
}
