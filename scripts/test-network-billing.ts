import assert from "node:assert/strict";
import { approveRun, listUsage } from "../lib/action-platform/action-network/attribution";
import {
  NotConnectedProvider,
  SimulatedPaymentProvider,
  authorizeCharge,
  captureCharge,
  createCharge,
  getCharge,
  processPaymentWebhook,
  refundCharge,
  setPaymentProvider,
  signWebhookBody,
  type PaymentProvider,
  type ProviderRequest,
  type ProviderResult,
} from "../lib/action-platform/action-network/billing";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { ledgerEntries, periodEnd, periodOf, sumEntries } from "../lib/action-platform/action-network/ledger";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { setPrice } from "../lib/action-platform/action-network/pricing";
import { creatorBalances, listSettlements, resolveSplitPolicy, setSplitPolicy, settleScope } from "../lib/action-platform/action-network/revenue";
import { SqlNetworkStore } from "../lib/action-platform/action-network/sql-store";
import { networkStore, type NetworkStore } from "../lib/action-platform/action-network/store";
import type { ChargeRecord, LedgerEntry, ProviderMode } from "../lib/action-platform/action-network/types";
import { getExecutableAction } from "../lib/action-platform/registry";
import type { ActionManifest } from "../lib/action-platform/types";
import { actorOf, breakFixture, fixtureManifest, openPgliteWithMigration, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const BILL_FIXTURE = { failure: "never_bill_failed", billFixtureData: true } as const;

async function expectCode(promise: Promise<unknown>, code: string, label: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assert.ok(isNetworkError(error), `${label}: ${String(error)}`);
    assert.equal(error.code, code, `${label}: ${error.message}`);
    return;
  }
  assert.fail(`${label}: expected ${code}`);
}

/**
 * CONTRACT-TEST DOUBLE, not a payment provider. It only lets the test create a charge whose providerMode is "live"
 * so the webhook path (the sole way provider facts become ledger facts) can be exercised. No money is involved.
 */
class ContractTestLiveProvider implements PaymentProvider {
  readonly id = "contract-test-live";
  readonly mode = "live" as const;
  async authorize(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: `ct_${request.chargeId}` };
  }
  async capture(): Promise<ProviderResult> {
    return { ok: false, error: "capture is confirmed asynchronously by webhook in this double" };
  }
  async void(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: request.providerRef ?? "ct_void" };
  }
  async refund(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: `ct_refund_${request.idempotencyKey}` };
  }
}

async function manifestOf(id: string): Promise<ActionManifest> {
  const manifest = await getExecutableAction(id);
  assert.ok(manifest, `${id} registered`);
  return manifest;
}

function expectedSplit(net: number, creatorBps: number): { creator: number; platform: number } {
  const platformBps = 10_000 - creatorBps;
  const fc = Math.floor((net * creatorBps) / 10_000);
  const fp = Math.floor((net * platformBps) / 10_000);
  let leftover = net - fc - fp;
  let creator = fc;
  let platform = fp;
  const remC = (net * creatorBps) % 10_000;
  const remP = (net * platformBps) % 10_000;
  while (leftover > 0) {
    if (remC >= remP) creator += 1;
    else platform += 1;
    leftover -= 1;
    if (leftover > 0) {
      if (remC >= remP) platform += 1;
      else creator += 1;
      leftover -= 1;
    }
  }
  return { creator, platform };
}

function journalSums(entries: LedgerEntry[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const entry of entries) sums.set(entry.journalId, (sums.get(entry.journalId) ?? 0) + entry.amountMinor);
  return sums;
}

/** Money path that only touches the Phase 14 store, so it can run unchanged on the file store and on PGlite. */
async function moneyScenario(store: NetworkStore, label: string): Promise<Record<string, number>> {
  const owner = actorOf(`${label}-owner`);
  const operator = actorOf(`${label}-operator`, "operator");
  const creator = await registerCreator(store, owner, { kind: "DEVELOPER", displayName: `Scenario ${label}`, ...terms });
  const sim = new SimulatedPaymentProvider({ feeBps: 290 });
  await setSplitPolicy(store, operator, { scope: "global", creatorBps: 7000 });

  const charge = await store.transaction((tx) =>
    createCharge(tx, sim, { usageId: `use_${label}_1`, userId: "buyer", creatorId: creator.id, actionId: `${label}.action`, amountMinor: 3333, currency: "KRW", approvalId: null }),
  );
  assert.equal(charge.status, "PENDING");
  const auth = await authorizeCharge(store, sim, charge.id);
  assert.ok(auth.ok);
  const captured = await captureCharge(store, sim, charge.id);
  assert.equal(captured.status, "CAPTURED");
  assert.equal(captured.providerMode, "simulated");
  await refundCharge(store, sim, { chargeId: charge.id, amountMinor: 1000, reason: "scenario", idempotencyKey: `${label}-r1`, actorId: operator.userId });
  const period = periodOf(new Date().toISOString());
  const result = await settleScope(store, operator, {
    creatorId: creator.id,
    actionId: `${label}.action`,
    period,
    currency: "KRW",
    mode: "simulated",
    asOf: new Date(Date.parse(periodEnd(period)) + 86_400_000).toISOString(),
  });
  assert.equal(result.status, "settled");
  const entries = await ledgerEntries(store, { creatorId: creator.id });
  for (const [journal, sum] of journalSums(entries)) assert.equal(sum, 0, `journal ${journal} balances (${label})`);
  const balances = await creatorBalances(store, { creatorId: creator.id, currency: "KRW" });
  return {
    entries: entries.length,
    settlementNet: result.status === "settled" ? result.settlement.netMinor : -1,
    creator: result.status === "settled" ? result.settlement.creatorMinor : -1,
    platform: result.status === "settled" ? result.settlement.platformMinor : -1,
    estimated: balances.estimatedPayableMinor,
    confirmed: balances.confirmedPayableMinor,
  };
}

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-bill-");
  const store = networkStore();
  const alice = actorOf("bill-alice");
  const reviewer = actorOf("bill-reviewer", "reviewer");
  const operator = actorOf("bill-operator", "operator");
  const buyer = actorOf("bill-buyer");
  const creator = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  const sim = new SimulatedPaymentProvider({ feeBps: 290, declineUserIds: ["bill-declined"] });
  setPaymentProvider(sim);

  await publishNetworkAction(store, alice, reviewer, { id: "bill.report", priceMinor: 5000, minMinor: 4000, maxMinor: 6000 });
  const manifest = await manifestOf("bill.report");

  // ---- a paid license needs the user's consent before anything else ----
  const noConsent = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "c0", policy: BILL_FIXTURE });
  assert.equal(noConsent.outcome, "blocked");
  if (noConsent.outcome === "blocked") {
    assert.equal(noConsent.code, "license_invalid");
    assert.equal(noConsent.reason, "consent_required");
  }
  const license = await getLicense(store, "bill.report", "1.0.0");
  for (const user of [buyer, actorOf("bill-other"), actorOf("bill-declined")]) await acceptLicense(store, user, license!.id);

  // ---- paid run needs the user's approval; without it nothing runs ----
  const noApproval = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a1", policy: BILL_FIXTURE });
  assert.equal(noApproval.outcome, "needs_approval");
  if (noApproval.outcome === "needs_approval") {
    assert.equal(noApproval.reason, "approval_missing");
    assert.equal(noApproval.quote.minMinor, 4000);
    assert.equal(noApproval.quote.maxMinor, 6000, "cost range is server computed");
  }
  assert.equal((await listUsage(store, {})).length, 0, "no approval -> no run, no usage");
  assert.equal((await store.find("charges")).length, 0, "no approval -> no charge");

  const { approval, quote } = await approveRun(store, buyer, { actionId: "bill.report" });
  assert.equal(quote.amountMinor, 5000);
  await expectCode(approveRun(store, buyer, { actionId: "attr.nope" }), "not_found", "approve unknown action");

  const someoneElse = await executeNetworkAction({ store, userId: "bill-other", manifest, input: {}, clientKey: "a1", approvalId: approval.id, policy: BILL_FIXTURE });
  assert.equal(someoneElse.outcome, "needs_approval");
  if (someoneElse.outcome === "needs_approval") assert.equal(someoneElse.reason, "approval_belongs_to_another_user");

  // ---- no provider: paid Actions fail closed and nothing is ever "captured" ----
  setPaymentProvider(new NotConnectedProvider("test: nothing connected"));
  const noProvider = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a1", approvalId: approval.id, policy: BILL_FIXTURE });
  assert.equal(noProvider.outcome, "blocked");
  if (noProvider.outcome === "blocked") assert.equal(noProvider.code, "provider_not_connected");
  assert.equal((await listUsage(store, {})).length, 0);
  assert.equal((await store.find("charges")).filter((c) => c.status === "CAPTURED").length, 0);
  const staleCharge = await store.transaction((tx) =>
    createCharge(tx, new NotConnectedProvider(), { usageId: "use_nc", userId: "x", creatorId: creator.id, actionId: "bill.report", amountMinor: 10, currency: "KRW", approvalId: null }),
  );
  const nc = await authorizeCharge(store, new NotConnectedProvider(), staleCharge.id);
  assert.equal(nc.ok, false);
  assert.equal(nc.charge.status, "FAILED");
  assert.equal(nc.charge.providerMode, "not_connected");
  await expectCode(captureCharge(store, new NotConnectedProvider(), staleCharge.id), "invalid_transition", "failed not_connected charge cannot be captured");
  setPaymentProvider(sim);

  // ---- simulated provider: approved paid run -> real execution -> capture -> ledger ----
  const paid = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a1", approvalId: approval.id, policy: BILL_FIXTURE });
  assert.equal(paid.outcome, "executed");
  if (paid.outcome !== "executed") return;
  assert.equal(paid.usage.billable, true);
  assert.equal(paid.usage.amountMinor, 5000);
  assert.ok(paid.usage.executionId && paid.execution?.verified, "real, verified execution record");
  assert.equal(paid.charge?.status, "CAPTURED");
  assert.equal(paid.charge?.providerMode, "simulated", "never reported as live");
  assert.equal(paid.charge?.capturedMinor, 5000);
  assert.equal(paid.charge?.approvalId, approval.id);
  let entries = await ledgerEntries(store, { chargeId: paid.charge!.id });
  assert.equal(sumEntries(entries), 0, "capture journals balance");
  assert.equal(sumEntries(entries, (e) => e.account === "clearing"), 5000 - 145, "clearing = gross - simulated processor fee");
  assert.equal(sumEntries(entries, (e) => e.account.startsWith("sales:")), -5000);
  assert.equal(sumEntries(entries, (e) => e.account === "processor_fees"), 145);
  assert.ok(entries.every((e) => e.mode === "simulated"));

  // ---- retry never double-bills ----
  const retry = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a1", approvalId: approval.id, policy: BILL_FIXTURE });
  assert.equal(retry.outcome, "replayed");
  assert.equal((await store.find("charges", { actionId: "bill.report" })).filter((c) => c.status === "CAPTURED").length, 1);
  assert.equal((await ledgerEntries(store, { chargeId: paid.charge!.id })).length, entries.length, "replay posts nothing");

  // ---- default policy: fixture-data output is not billable, charge is voided ----
  const a2 = await approveRun(store, buyer, { actionId: "bill.report" });
  const fixtureRun = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a2", approvalId: a2.approval.id });
  assert.equal(fixtureRun.outcome, "executed");
  if (fixtureRun.outcome === "executed") {
    assert.equal(fixtureRun.usage.billable, false);
    assert.equal(fixtureRun.usage.billableReason, "fixture_data_not_billable");
    assert.equal(fixtureRun.charge?.status, "VOIDED");
    assert.equal((await ledgerEntries(store, { chargeId: fixtureRun.charge!.id })).length, 0, "void leaves no ledger trace");
  }

  // ---- failed paid run: voided, never billed; the later good retry bills exactly once ----
  await breakFixture("bill.report");
  const a3 = await approveRun(store, buyer, { actionId: "bill.report" });
  const failedRun = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a3", approvalId: a3.approval.id, policy: BILL_FIXTURE });
  assert.equal(failedRun.outcome, "executed");
  if (failedRun.outcome === "executed") {
    assert.equal(failedRun.usage.execStatus, "failed");
    assert.equal(failedRun.usage.billable, false);
    assert.equal(failedRun.charge?.status, "VOIDED");
  }
  await fixtureManifest({ id: "bill.report" });
  const healedRun = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a3", approvalId: a3.approval.id, policy: BILL_FIXTURE });
  assert.equal(healedRun.outcome, "executed");
  if (healedRun.outcome === "executed") assert.equal(healedRun.charge?.status, "CAPTURED");
  const a3Charges = (await store.find("charges", { userId: buyer.userId })).filter((c) => String(c.usageId) !== paid.usage.id);
  assert.equal(a3Charges.filter((c) => c.status === "CAPTURED").length, 1 + 0, "only the healed retry is captured for a3 (a2 voided)");

  // ---- price change invalidates an old approval; old usage keeps the old plan ----
  const a4 = await approveRun(store, buyer, { actionId: "bill.report" });
  const v2 = await setPrice(store, alice, { actionId: "bill.report", currency: "KRW", unit: "per_execution", amountMinor: 7000 });
  const stale = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a4", approvalId: a4.approval.id, policy: BILL_FIXTURE });
  assert.equal(stale.outcome, "needs_approval");
  if (stale.outcome === "needs_approval") assert.equal(stale.reason, "price_changed_since_approval");
  assert.equal(stale.outcome === "needs_approval" ? stale.quote.amountMinor : 0, 7000);
  const a5 = await approveRun(store, buyer, { actionId: "bill.report" });
  const repriced = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "a4", approvalId: a5.approval.id, policy: BILL_FIXTURE });
  assert.equal(repriced.outcome, "executed");
  if (repriced.outcome === "executed") {
    assert.equal(repriced.usage.amountMinor, 7000);
    assert.equal(repriced.usage.pricePlanId, v2.id);
  }
  assert.notEqual(paid.usage.pricePlanId, v2.id);
  assert.equal((await store.get("usageEvents", paid.usage.id))?.pricePlanId, paid.usage.pricePlanId, "earlier usage still points at the earlier price plan");

  // ---- authorization declined: no run, charge FAILED ----
  const d1 = await approveRun(store, actorOf("bill-declined"), { actionId: "bill.report" });
  const declined = await executeNetworkAction({ store, userId: "bill-declined", manifest, input: {}, clientKey: "d1", approvalId: d1.approval.id, policy: BILL_FIXTURE });
  assert.equal(declined.outcome, "blocked");
  const declinedUsage = (await listUsage(store, { userId: "bill-declined" }))[0];
  assert.equal(declinedUsage?.execStatus, "blocked");
  assert.equal(declinedUsage?.executionId, null, "declined payment -> no execution");
  assert.equal((await store.find("charges", { userId: "bill-declined" }))[0]?.status, "FAILED");

  // ---- refunds are new entries; nothing is edited or deleted ----
  const chargeId = paid.charge!.id;
  const beforeRefund = await ledgerEntries(store, { chargeId });
  await expectCode(refundCharge(store, sim, { chargeId, amountMinor: 6000, reason: "too much", idempotencyKey: "rf-over", actorId: operator.userId }), "validation_failed", "over-refund");
  const refund1 = await refundCharge(store, sim, { chargeId, amountMinor: 1200, reason: "quality", idempotencyKey: "rf1", actorId: operator.userId });
  assert.equal(refund1.charge.status, "PARTIALLY_REFUNDED");
  assert.equal(refund1.charge.refundedMinor, 1200);
  const refundReplay = await refundCharge(store, sim, { chargeId, amountMinor: 1200, reason: "quality", idempotencyKey: "rf1", actorId: operator.userId });
  assert.equal(refundReplay.posted, false);
  assert.equal((await getCharge(store, chargeId))?.refundedMinor, 1200, "same refund key never applies twice");
  const afterRefund = await ledgerEntries(store, { chargeId });
  assert.equal(afterRefund.length, beforeRefund.length + 2);
  for (const old of beforeRefund) assert.deepEqual(afterRefund.find((e) => e.id === old.id), old, "original entries untouched");
  assert.ok(afterRefund.filter((e) => e.kind === "refund").every((e) => e.refEntryId), "refund entries reference the original capture");
  await assert.rejects(() => store.update("ledger", beforeRefund[0]!.id, { amountMinor: 1 }), /append-only/);
  const refund2 = await refundCharge(store, sim, { chargeId, amountMinor: 3800, reason: "rest", idempotencyKey: "rf2", actorId: operator.userId });
  assert.equal(refund2.charge.status, "REFUNDED");
  await expectCode(refundCharge(store, sim, { chargeId, amountMinor: 1, reason: "again", idempotencyKey: "rf3", actorId: operator.userId }), "invalid_transition", "refund after full refund");
  await expectCode(refundCharge(store, new NotConnectedProvider(), { chargeId: staleCharge.id, amountMinor: 1, reason: "x", idempotencyKey: "rf-nc", actorId: operator.userId }), "invalid_transition", "refund of an uncaptured charge");

  // ---- settlement: fail closed without a split policy; configurable split; honest balances ----
  const period = periodOf(new Date().toISOString());
  const asOf = new Date(Date.parse(periodEnd(period)) + 86_400_000).toISOString();
  const scope = { creatorId: creator.id, actionId: "bill.report", period, currency: "KRW", mode: "simulated" as ProviderMode, asOf };
  await expectCode(settleScope(store, buyer, scope), "forbidden", "settlement is operator-only");
  await expectCode(settleScope(store, operator, { ...scope, asOf: new Date().toISOString() }), "conflict", "open period cannot be settled");
  await assert.rejects(() => settleScope(store, operator, scope), /no split policy/);
  assert.equal((await listSettlements(store, { creatorId: creator.id })).length, 0, "failed settlement wrote nothing");
  await expectCode(setSplitPolicy(store, alice, { scope: "global", creatorBps: 5000 }), "forbidden", "creators cannot set splits");
  await assert.rejects(() => setSplitPolicy(store, operator, { scope: "global", creatorBps: 10_001 }), /creatorBps/);
  const policy = await setSplitPolicy(store, operator, { scope: "global", creatorBps: 6500 });
  assert.equal(policy.platformBps, 3500);
  const result = await settleScope(store, operator, scope);
  assert.equal(result.status, "settled");
  if (result.status !== "settled") return;
  const s = result.settlement;
  const captured = (await store.find("charges", { actionId: "bill.report" })).filter((c) => Number(c.capturedMinor) > 0);
  const gross = captured.reduce((sum, c) => sum + Number(c.capturedMinor), 0);
  const refunds = captured.reduce((sum, c) => sum + Number(c.refundedMinor), 0);
  const fees = captured.reduce((sum, c) => sum + Math.round((Number(c.capturedMinor) * 290) / 10_000), 0);
  assert.equal(s.grossMinor, gross);
  assert.equal(s.refundsMinor, refunds);
  assert.equal(s.feesMinor, fees);
  assert.equal(s.netMinor, gross - refunds - fees);
  assert.deepEqual({ creator: s.creatorMinor, platform: s.platformMinor }, expectedSplit(s.netMinor, 6500), "split uses the configured bps with remainder rules");
  assert.equal(s.creatorMinor + s.platformMinor, s.netMinor);
  assert.equal(s.policyId, policy.id);
  assert.equal((await settleScope(store, operator, scope)).status, "already_settled");
  const bal = await creatorBalances(store, { creatorId: creator.id, currency: "KRW" });
  assert.equal(bal.estimatedPayableMinor, s.creatorMinor, "simulated money is only ever an estimate");
  assert.equal(bal.confirmedPayableMinor, 0, "nothing simulated counts as confirmed");
  for (const [journal, sum] of journalSums(await ledgerEntries(store, { creatorId: creator.id }))) assert.equal(sum, 0, `journal ${journal} balances`);

  // ---- later refund of an already-settled sale: clawback adjustment, never a deletion ----
  const clawTarget = repriced.outcome === "executed" ? repriced.charge! : null;
  assert.ok(clawTarget && clawTarget.status === "CAPTURED");
  const payableBefore = (await creatorBalances(store, { creatorId: creator.id, currency: "KRW" })).estimatedPayableMinor;
  const clawback = await refundCharge(store, sim, { chargeId: clawTarget.id, amountMinor: 1000, reason: "post-settlement", idempotencyKey: "claw1", actorId: operator.userId });
  assert.equal(clawback.entries.length, 3);
  assert.deepEqual(clawback.entries.map((e) => e.kind), ["refund", "adjustment", "adjustment"]);
  assert.equal(sumEntries(clawback.entries), 0);
  const payableAfter = (await creatorBalances(store, { creatorId: creator.id, currency: "KRW" })).estimatedPayableMinor;
  assert.equal(payableBefore - payableAfter, 650, "clawback uses the settlement's own policy (6500 bps of 1000)");
  assert.equal((await listSettlements(store, { creatorId: creator.id }))[0]?.creatorMinor, s.creatorMinor, "the settled row itself is never rewritten");

  // ---- split policy precedence: action > creator > global, versioned, never retroactive ----
  await setSplitPolicy(store, operator, { scope: "creator", scopeId: creator.id, creatorBps: 5000 });
  const soon = new Date(Date.now() + 60_000).toISOString();
  assert.equal((await resolveSplitPolicy(store, { creatorId: creator.id, actionId: "bill.report", at: soon }))?.scope, "creator", "creator policy outranks global");
  await setSplitPolicy(store, operator, { scope: "action", scopeId: "bill.report", creatorBps: 9000 });
  assert.equal((await resolveSplitPolicy(store, { creatorId: creator.id, actionId: "bill.report", at: soon }))?.creatorBps, 9000, "action policy outranks creator");
  assert.equal((await resolveSplitPolicy(store, { creatorId: creator.id, actionId: "bill.report", at: "2020-01-01T00:00:00Z" })), null, "a policy never applies before it took effect");
  await expectCode(setSplitPolicy(store, operator, { scope: "global", creatorBps: 5000, effectiveFrom: "2020-01-01T00:00:00Z" }), "validation_failed", "no retroactive split");

  // ---- webhooks: signature + idempotency; only live charges move ----
  const live = new ContractTestLiveProvider();
  const liveCharge = await store.transaction((tx) =>
    createCharge(tx, live, { usageId: "use_live_1", userId: "bill-buyer", creatorId: creator.id, actionId: "bill.report", amountMinor: 2000, currency: "KRW", approvalId: null }),
  );
  assert.equal(liveCharge.providerMode, "live");
  assert.ok((await authorizeCharge(store, live, liveCharge.id)).ok);
  const secret = "whsec_test_secret";
  const body = JSON.stringify({ id: "evt_1", type: "charge.captured", chargeId: liveCharge.id, amountMinor: 2000, feeMinor: 60, providerRef: "ct_1" });
  assert.equal((await processPaymentWebhook(store, { provider: live.id, rawBody: body, signature: "deadbeef", secret })).status, "rejected_signature");
  assert.equal((await processPaymentWebhook(store, { provider: live.id, rawBody: body, signature: null, secret })).status, "rejected_signature");
  assert.equal((await processPaymentWebhook(store, { provider: live.id, rawBody: body, signature: signWebhookBody(body, secret), secret: "" })).status, "rejected_signature", "no configured secret -> nothing is trusted");
  assert.equal((await getCharge(store, liveCharge.id))?.status, "AUTHORIZED", "bad signatures changed nothing");
  const goodSig = signWebhookBody(body, secret);
  assert.deepEqual(await processPaymentWebhook(store, { provider: live.id, rawBody: body, signature: goodSig, secret }), { status: "processed", outcome: "captured" });
  const liveCaptured = (await getCharge(store, liveCharge.id)) as ChargeRecord;
  assert.equal(liveCaptured.status, "CAPTURED");
  assert.equal(liveCaptured.providerMode, "live");
  assert.equal((await processPaymentWebhook(store, { provider: live.id, rawBody: body, signature: goodSig, secret })).status, "duplicate");
  assert.equal((await ledgerEntries(store, { chargeId: liveCharge.id })).length, 4, "duplicate delivery posted nothing");
  const mismatch = JSON.stringify({ id: "evt_2", type: "charge.captured", chargeId: liveCharge.id, amountMinor: 1 });
  assert.equal((await processPaymentWebhook(store, { provider: live.id, rawBody: mismatch, signature: signWebhookBody(mismatch, secret), secret })).status, "processed");
  const simCharge = paid.charge!.id;
  const forged = JSON.stringify({ id: "evt_3", type: "charge.refunded", chargeId: simCharge, amountMinor: 1 });
  const forgedResult = await processPaymentWebhook(store, { provider: "x", rawBody: forged, signature: signWebhookBody(forged, secret), secret });
  assert.deepEqual(forgedResult, { status: "processed", outcome: "ignored_non_live_charge" }, "a webhook cannot touch a simulated charge");
  const liveBal = await creatorBalances(store, { creatorId: creator.id, currency: "KRW" });
  assert.equal(liveBal.pendingUnsettledMinor.live, 2000 - 60, "live captured but unsettled is its own bucket");
  const liveRefund = JSON.stringify({ id: "evt_4", type: "charge.refunded", chargeId: liveCharge.id, amountMinor: 500, providerRef: "ct_r1" });
  assert.deepEqual(await processPaymentWebhook(store, { provider: live.id, rawBody: liveRefund, signature: signWebhookBody(liveRefund, secret), secret }), { status: "processed", outcome: "refunded" });
  assert.equal((await getCharge(store, liveCharge.id))?.status, "PARTIALLY_REFUNDED");

  // ---- same money path on a real Postgres engine (PGlite) gives identical numbers ----
  setPaymentProvider(null);
  const fileScenario = await moneyScenario(await (async () => {
    const { FileNetworkStore } = await import("../lib/action-platform/action-network/store");
    return new FileNetworkStore(`${process.env.ACTION_PLATFORM_ROOT}/parity-file`);
  })(), "pf");
  const pg = await openPgliteWithMigration();
  if (pg) {
    const sqlScenario = await moneyScenario(new SqlNetworkStore(pg.sql), "pf");
    assert.deepEqual(sqlScenario, fileScenario, "file store and Postgres agree on every number");
    const unbalanced = pg.db.exec(`insert into public.network_ledger (id, journal_id, seq, account, amount_minor, currency, kind, mode, period, idempotency_key, meta, created_at)
      values ('x1','jx',0,'clearing',5,'KRW','capture','simulated','2026-12','jx:0','{}', now())`);
    await assert.rejects(() => unbalanced, /not balanced/);
    await pg.close();
  }

  console.log("network billing ok - approval gate, simulated vs not_connected honesty, ledger, refunds, settlement, webhooks");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
