import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { latestPublished } from "@/lib/action-platform/action-network/publishing";
import { quoteFor, type Quote } from "@/lib/action-platform/action-network/pricing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { FailurePolicy, NetworkActor, UsageEvent } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

/* ------------------------------------------------------------------------------------------------
 * Billing policy. "Did it run" and "should the user pay" are separate questions.
 * Default is the user-protective one: pay only for a verified success on live data.
 * ---------------------------------------------------------------------------------------------- */

export type BillingPolicy = {
  failure: FailurePolicy;
  /** Fixture/sample-data output is not a real result, so by default it is not billable. */
  billFixtureData: boolean;
};

export const DEFAULT_BILLING_POLICY: BillingPolicy = { failure: "never_bill_failed", billFixtureData: false };

export type ExecutionFacts = {
  status: "succeeded" | "partial" | "failed";
  verified: boolean;
  dataMode: "fixture" | "live";
};

export function decideBillable(facts: ExecutionFacts, policy: BillingPolicy): { billable: boolean; reason: string } {
  if (facts.status === "failed") return { billable: false, reason: "execution_failed" };
  if (facts.dataMode === "fixture" && !policy.billFixtureData) return { billable: false, reason: "fixture_data_not_billable" };
  if (facts.status === "partial") {
    return policy.failure === "bill_partial" && facts.verified
      ? { billable: true, reason: "partial_billed_by_policy" }
      : { billable: false, reason: "partial_not_billable" };
  }
  if (!facts.verified) {
    return policy.failure === "bill_if_unverified_ran"
      ? { billable: true, reason: "unverified_billed_by_policy" }
      : { billable: false, reason: "verification_failed_not_billable" };
  }
  return { billable: true, reason: "verified_success" };
}

export function verifyStatusOf(facts: ExecutionFacts): UsageEvent["verifyStatus"] {
  return facts.verified ? "verified" : "unverified";
}

/* ------------------------------------------------------------------------------------------------
 * Run approval: a user's explicit "yes" to a specific price. Agents cannot create one on the user's behalf
 * (the API requires an authenticated user actor) and a price change invalidates it.
 * ---------------------------------------------------------------------------------------------- */

export type RunApproval = {
  id: string;
  userId: string;
  actionId: string;
  actionVersion: string;
  pricePlanId: string;
  currency: string;
  maxMinor: number;
  quantity: number;
  planId: string | null;
  nodeId: string | null;
  approvedAt: string;
  expiresAt: string;
};

export async function approveRun(
  store: NetworkStore,
  actor: NetworkActor,
  input: { actionId: string; version?: string; quantity?: number; planId?: string | null; nodeId?: string | null; ttlMinutes?: number },
): Promise<{ approval: RunApproval; quote: Quote }> {
  const version = input.version ?? (await latestPublished(store, input.actionId))?.version;
  if (!version) throw new NetworkError("not_found", "no published version of this Action");
  const quote = await quoteFor(store, { actionId: input.actionId, quantity: input.quantity });
  if (quote.free || !quote.pricePlanId || !quote.currency) {
    throw new NetworkError("validation_failed", "this Action is free; no approval is needed");
  }
  const ttl = Math.min(Math.max(input.ttlMinutes ?? 15, 1), 24 * 60);
  const now = new Date();
  const inserted = await store.insert("runApprovals", {
    id: newId("apv"),
    userId: actor.userId,
    actionId: input.actionId,
    actionVersion: version,
    pricePlanId: quote.pricePlanId,
    currency: quote.currency,
    maxMinor: quote.maxMinor,
    quantity: quote.quantity,
    planId: input.planId ?? null,
    nodeId: input.nodeId ?? null,
    approvedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl * 60_000).toISOString(),
  });
  await writeAudit(store, {
    actor: { id: actor.userId, role: "user" },
    event: "run.approved",
    entityType: "run_approval",
    entityId: String(inserted.row.id),
    detail: { actionId: input.actionId, version, maxMinor: quote.maxMinor, currency: quote.currency, pricePlanId: quote.pricePlanId },
  });
  return { approval: inserted.row as unknown as RunApproval, quote };
}

export type ApprovalCheck = { ok: boolean; reason: string; approval: RunApproval | null };

export async function checkApproval(
  store: NetworkStore,
  input: { approvalId: string | null | undefined; userId: string; actionId: string; version: string; quote: Quote; planId: string | null; nodeId: string | null; at?: string },
): Promise<ApprovalCheck> {
  if (!input.approvalId) return { ok: false, reason: "approval_missing", approval: null };
  const row = await store.get("runApprovals", input.approvalId);
  if (!row) return { ok: false, reason: "approval_not_found", approval: null };
  const approval = row as unknown as RunApproval;
  const fail = (reason: string): ApprovalCheck => ({ ok: false, reason, approval });
  if (approval.userId !== input.userId) return fail("approval_belongs_to_another_user");
  if (approval.actionId !== input.actionId || approval.actionVersion !== input.version) return fail("approval_for_different_action_or_version");
  if (Date.parse(input.at ?? new Date().toISOString()) >= Date.parse(approval.expiresAt)) return fail("approval_expired");
  if (approval.pricePlanId !== input.quote.pricePlanId) return fail("price_changed_since_approval");
  if (approval.currency !== input.quote.currency) return fail("currency_changed_since_approval");
  if (approval.quantity !== input.quote.quantity) return fail("quantity_differs_from_approval");
  if (input.quote.amountMinor > approval.maxMinor) return fail("amount_exceeds_approved_maximum");
  if (approval.planId && approval.planId !== input.planId) return fail("approval_for_different_plan");
  if (approval.nodeId && approval.nodeId !== input.nodeId) return fail("approval_for_different_step");
  return { ok: true, reason: "ok", approval };
}

/* ------------------------------------------------------------------------------------------------
 * Usage attribution
 * ---------------------------------------------------------------------------------------------- */

/**
 * Billable (or successful) usage is keyed by the bare run key, so a retry can never produce a second billable
 * row. Non-billable attempts are keyed `#f<n>`, so a failed first attempt does not block a later good one.
 */
export function usageKey(base: string, billable: boolean, priorFailedAttempts: number): string {
  return billable ? base : `${base}#f${priorFailedAttempts + 1}`;
}

export function runKey(input: { userId: string; actionId: string; planId: string | null; nodeId: string | null; clientKey?: string | null }): string {
  return ["run", input.userId, input.planId ?? "direct", input.nodeId ?? input.actionId, input.clientKey ?? "-"].join(":");
}

export async function findSettledUsage(store: NetworkStore, base: string): Promise<UsageEvent | null> {
  const rows = await store.find("usageEvents", { idempotencyKey: base });
  return rows[0] ? (rows[0] as unknown as UsageEvent) : null;
}

export async function countFailedAttempts(store: NetworkStore, input: { userId: string; actionId: string; planId: string | null; nodeId: string | null }, base: string): Promise<number> {
  const rows = await store.find("usageEvents", { userId: input.userId, actionId: input.actionId, planId: input.planId, nodeId: input.nodeId });
  return rows.filter((row) => String(row.idempotencyKey).startsWith(`${base}#f`)).length;
}

export async function listUsage(
  store: NetworkStore,
  where: { userId?: string; creatorId?: string; actionId?: string; planId?: string } = {},
): Promise<UsageEvent[]> {
  const filter: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(where)) if (value) filter[key] = value;
  return (await store.find("usageEvents", filter, { orderBy: "createdAt" })) as unknown as UsageEvent[];
}

export type PlanContribution = {
  nodeId: string | null;
  actionId: string;
  actionVersion: string;
  creatorId: string;
  execStatus: UsageEvent["execStatus"];
  verifyStatus: UsageEvent["verifyStatus"];
  billable: boolean;
  billableReason: string;
  amountMinor: number;
  currency: string;
  pricePlanId: string | null;
  licenseId: string | null;
  executionId: string | null;
  usageId: string;
};

/** Per-Action contribution of one Phase 13 composition run (one row per node that actually ran). */
export async function planContributions(store: NetworkStore, planId: string): Promise<{ contributions: PlanContribution[]; totalsByCurrency: Record<string, number>; creators: string[] }> {
  const usage = await listUsage(store, { planId });
  const contributions: PlanContribution[] = usage.map((event) => ({
    nodeId: event.nodeId,
    actionId: event.actionId,
    actionVersion: event.actionVersion,
    creatorId: event.creatorId,
    execStatus: event.execStatus,
    verifyStatus: event.verifyStatus,
    billable: event.billable,
    billableReason: event.billableReason,
    amountMinor: event.amountMinor,
    currency: event.currency,
    pricePlanId: event.pricePlanId,
    licenseId: event.licenseId,
    executionId: event.executionId,
    usageId: event.id,
  }));
  const totalsByCurrency: Record<string, number> = {};
  for (const c of contributions) if (c.billable) totalsByCurrency[c.currency] = (totalsByCurrency[c.currency] ?? 0) + c.amountMinor;
  return { contributions, totalsByCurrency, creators: [...new Set(contributions.map((c) => c.creatorId))] };
}
