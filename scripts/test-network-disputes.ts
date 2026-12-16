import assert from "node:assert/strict";
import { approveRun } from "../lib/action-platform/action-network/attribution";
import { SimulatedPaymentProvider, setPaymentProvider, type PaymentProvider, type ProviderRequest, type ProviderResult } from "../lib/action-platform/action-network/billing";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { addDisputeNote, fileDispute, listDisputes, resolveDispute } from "../lib/action-platform/action-network/disputes";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { ACCOUNTS, ledgerEntries, periodEnd, periodOf, postJournal, sumEntries } from "../lib/action-platform/action-network/ledger";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import {
  approvePayout,
  listPayouts,
  markPayoutProcessing,
  payoutEligibility,
  payoutStatement,
  placePayoutOnHold,
  recordPayoutResult,
  releasePayoutHold,
  requestPayout,
} from "../lib/action-platform/action-network/payout";
import { findPublication } from "../lib/action-platform/action-network/publishing";
import { creatorBalances, setSplitPolicy, settleScope } from "../lib/action-platform/action-network/revenue";
import { SqlNetworkStore } from "../lib/action-platform/action-network/sql-store";
import { networkStore } from "../lib/action-platform/action-network/store";
import type { ChargeRecord } from "../lib/action-platform/action-network/types";
import { getExecutableAction } from "../lib/action-platform/registry";
import { actorOf, openPgliteWithMigration, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const BILL = { failure: "never_bill_failed", billFixtureData: true } as const;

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

/** CONTRACT-TEST DOUBLE, not a payment provider: only lets the test reach the "live provider connected" branch. */
class ContractTestLiveProvider implements PaymentProvider {
  readonly id = "contract-test-live";
  readonly mode = "live" as const;
  async authorize(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: `ct_${request.chargeId}` };
  }
  async capture(): Promise<ProviderResult> {
    return { ok: false, error: "n/a" };
  }
  async void(): Promise<ProviderResult> {
    return { ok: true };
  }
  async refund(): Promise<ProviderResult> {
    return { ok: true };
  }
}

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-disp-");
  process.env.RIMVIO_PAYOUT_THRESHOLDS = JSON.stringify({ KRW: 10_000 });
  const store = networkStore();
  const alice = actorOf("disp-alice");
  const reviewer = actorOf("disp-reviewer", "reviewer");
  const operator = actorOf("disp-operator", "operator");
  const buyer = actorOf("disp-buyer");
  const stranger = actorOf("disp-stranger");
  const bob = actorOf("disp-bob");
  const creator = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  const bobCreator = await registerCreator(store, bob, { kind: "DEVELOPER", displayName: "Bob", ...terms });
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));
  await setSplitPolicy(store, operator, { scope: "global", creatorBps: 7000 });

  await publishNetworkAction(store, alice, reviewer, { id: "disp.report", priceMinor: 50_000, minMinor: 40_000, maxMinor: 60_000 });
  await publishNetworkAction(store, bob, reviewer, { id: "disp.other", priceMinor: 1000 });
  const manifest = (await getExecutableAction("disp.report"))!;
  const license = (await getLicense(store, "disp.report", "1.0.0"))!;
  await acceptLicense(store, buyer, license.id);
  const { approval } = await approveRun(store, buyer, { actionId: "disp.report" });
  const run = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "d1", approvalId: approval.id, policy: BILL });
  assert.equal(run.outcome, "executed");
  if (run.outcome !== "executed") return;
  const usage = run.usage;
  const charge = run.charge as ChargeRecord;
  assert.equal(charge.status, "CAPTURED");
  const ledgerBefore = (await ledgerEntries(store, {})).length;

  // ---------------- filing ----------------
  await expectCode(fileDispute(store, stranger, { type: "WRONG_BILLING", usageId: usage.id, description: "I did not run this at all" }), "forbidden", "cannot dispute others' runs");
  await expectCode(fileDispute(store, buyer, { type: "WRONG_BILLING", usageId: usage.id, description: "short" }), "validation_failed", "description required");
  await expectCode(fileDispute(store, buyer, { type: "FAILED_RUN", description: "no reference at all here" }), "validation_failed", "consumer dispute needs a reference");
  await expectCode(fileDispute(store, buyer, { type: "FAILED_RUN", usageId: usage.id, executionId: "exe_does_not_exist", description: "bogus execution link" }), "validation_failed", "execution link must exist");
  await expectCode(fileDispute(store, stranger, { type: "IP_CLAIM", description: "this copies my work verbatim" }), "validation_failed", "claim needs an Action");

  const dispute = await fileDispute(store, buyer, {
    type: "WRONG_BILLING",
    usageId: usage.id,
    chargeId: charge.id,
    executionId: usage.executionId,
    description: "Charged the full price but the table was only a sample",
    evidenceRefs: ["screenshot:abc"],
  });
  assert.equal(dispute.status, "OPEN");
  assert.equal(dispute.creatorId, creator.id);
  assert.equal(dispute.chargeId, charge.id);
  assert.ok(dispute.evidenceRefs.includes(`execution:${usage.executionId}`) && dispute.evidenceRefs.includes("screenshot:abc"));
  const again = await fileDispute(store, buyer, { type: "WRONG_BILLING", usageId: usage.id, description: "Same complaint filed a second time" });
  assert.equal(again.id, dispute.id, "re-filing an open dispute is idempotent");

  // ---------------- investigation ----------------
  await expectCode(addDisputeNote(store, buyer, dispute.id, "I am investigating myself"), "forbidden", "filer cannot write the investigation log");
  const investigating = await addDisputeNote(store, operator, dispute.id, "Compared the output rows against the Action's declared outputs.");
  assert.equal(investigating.status, "INVESTIGATING");
  await addDisputeNote(store, reviewer, dispute.id, "Output matches fixture-data mode; billing basis questionable.");
  const operatorView = (await listDisputes(store, operator)).find((row) => row.id === dispute.id)!;
  assert.equal(operatorView.investigation.filter((entry) => entry.event === "dispute.note").length, 2);
  const creatorView = (await listDisputes(store, alice)).find((row) => row.id === dispute.id)!;
  assert.equal(creatorView.filedBy, null, "creator does not see the filer");
  assert.equal(creatorView.investigation.length, 0, "creator does not see internal notes");
  assert.equal((await listDisputes(store, bob)).length, 0, "another creator sees none");
  assert.equal((await listDisputes(store, stranger)).length, 0, "an unrelated user sees none");
  assert.equal((await listDisputes(store, buyer)).length, 1, "filer sees their own dispute");

  // ---------------- open dispute holds money ----------------
  const period = periodOf(new Date().toISOString());
  const scope = { creatorId: creator.id, actionId: "disp.report", period, currency: "KRW", mode: "simulated" as const, asOf: new Date(Date.parse(periodEnd(period)) + 86_400_000).toISOString() };
  const held = await settleScope(store, operator, scope);
  assert.equal(held.status, "held");
  if (held.status === "held") assert.ok(held.reasons.includes("open_dispute"));

  // ---------------- resolution: refund is an adjusting journal, never a deletion ----------------
  await expectCode(resolveDispute(store, alice, dispute.id, { outcome: "refund", note: "creator tries to resolve" }), "forbidden", "creators cannot resolve");
  await expectCode(resolveDispute(store, operator, dispute.id, { outcome: "refund", note: "too much", refundMinor: charge.capturedMinor + 1 }), "validation_failed", "cannot refund more than captured");
  assert.equal((await store.get("disputes", dispute.id))!.status, "INVESTIGATING", "a failed resolution leaves the dispute open");
  const resolved = await resolveDispute(store, operator, dispute.id, { outcome: "refund", note: "Partial refund: sample-only output", refundMinor: 10_000 });
  assert.equal(resolved.status, "RESOLVED_REFUND");
  assert.equal(resolved.resolution?.refundMinor, 10_000);
  assert.ok((resolved.resolution?.adjustmentEntryIds.length ?? 0) >= 2, "refund recorded as ledger entries");
  const afterRefund = (await store.get("charges", charge.id)) as unknown as ChargeRecord;
  assert.equal(afterRefund.status, "PARTIALLY_REFUNDED");
  assert.equal(afterRefund.refundedMinor, 10_000);
  const ledgerAfter = await ledgerEntries(store, {});
  assert.ok(ledgerAfter.length > ledgerBefore, "refund adds rows");
  assert.equal(sumEntries(ledgerAfter), 0, "ledger still balances");
  for (const id of resolved.resolution!.adjustmentEntryIds) assert.ok(ledgerAfter.some((e) => e.id === id));
  assert.ok((await store.get("usageEvents", usage.id)) && (await store.get("charges", charge.id)), "usage and charge evidence is untouched");
  await expectCode(resolveDispute(store, operator, dispute.id, { outcome: "no_action", note: "again" }), "invalid_transition", "resolved is final");
  const replayRefund = await store.find("ledger", { chargeId: charge.id, kind: "refund" });
  assert.ok(replayRefund.length >= 1);

  // ---------------- security dispute -> suspension blocks runs ----------------
  const security = await fileDispute(store, stranger, { type: "SECURITY", actionId: "disp.report", description: "The Action exfiltrates workspace data to a URL" });
  assert.equal(security.creatorId, creator.id);
  const suspended = await resolveDispute(store, operator, security.id, { outcome: "restrict", standing: "SUSPENDED", note: "Suspended pending security review" });
  assert.equal(suspended.status, "RESOLVED_RESTRICTED");
  assert.equal((await findPublication(store, "disp.report", "1.0.0"))!.state, "SUSPENDED");
  const blockedRun = await executeNetworkAction({ store, userId: buyer.userId, manifest, input: {}, clientKey: "d2", approvalId: approval.id, policy: BILL });
  assert.equal(blockedRun.outcome, "blocked", "suspended Action never runs");
  const other = await fileDispute(store, buyer, { type: "LICENSE_VIOLATION", actionId: "disp.other", description: "Resells outputs against the license" });
  assert.equal(other.creatorId, bobCreator.id);
  const rejected = await resolveDispute(store, operator, other.id, { outcome: "reject", note: "Not substantiated" });
  assert.equal(rejected.status, "REJECTED");

  // ---------------- settlement after the dispute closed: simulated, labelled, creator-scoped ----------------
  const settled = await settleScope(store, operator, scope);
  assert.equal(settled.status, "settled");
  const balances = await creatorBalances(store, { creatorId: creator.id, currency: "KRW" });
  assert.ok(balances.estimatedPayableMinor > 0);
  assert.equal(balances.confirmedPayableMinor, 0, "nothing is confirmed without a live provider");

  // ---------------- payout: honest lifecycle ----------------
  const eligibility = await payoutEligibility(store, { creatorId: creator.id, currency: "KRW", mode: "simulated" });
  assert.equal(eligibility.thresholdMinor, 10_000);
  assert.equal(eligibility.status, "PENDING");
  assert.match(eligibility.note, /simulated/i);
  await expectCode(requestPayout(store, bob, { currency: "KRW", mode: "simulated", idempotencyKey: "bob-p1" }), "validation_failed", "bob has nothing to pay out");
  await expectCode(requestPayout(store, stranger, { currency: "KRW", mode: "simulated", idempotencyKey: "x1" }), "forbidden", "non-creators cannot request payouts");
  await expectCode(requestPayout(store, alice, { currency: "KRW", mode: "not_connected", idempotencyKey: "x2" }), "validation_failed", "no payouts for not_connected balances");
  await expectCode(requestPayout(store, alice, { currency: "KRW", mode: "simulated", idempotencyKey: "alice-low", amountMinor: 500 }), "validation_failed", "below threshold");

  const payout = await requestPayout(store, alice, { currency: "KRW", mode: "simulated", idempotencyKey: "alice-p1" });
  assert.equal(payout.status, "PENDING");
  assert.equal(payout.amountMinor, eligibility.availableMinor);
  assert.equal((await requestPayout(store, alice, { currency: "KRW", mode: "simulated", idempotencyKey: "alice-p1" })).id, payout.id, "idempotent request");
  await expectCode(requestPayout(store, bob, { currency: "KRW", mode: "simulated", idempotencyKey: "alice-p1" }), "forbidden", "idempotency key is creator scoped");
  assert.equal((await payoutEligibility(store, { creatorId: creator.id, currency: "KRW", mode: "simulated" })).availableMinor, 0, "requested amount is reserved");
  assert.equal(/bank/i.test(JSON.stringify(payout.statement)), true, "statement states where bank data lives");
  assert.equal((payout.statement as Record<string, unknown>).labelled, "estimated_simulated_not_payable");
  await expectCode(approvePayout(store, alice, payout.id), "forbidden", "creators cannot approve");
  const held2 = await placePayoutOnHold(store, operator, payout.id, "manual review");
  assert.equal(held2.status, "ON_HOLD");
  const released = await releasePayoutHold(store, operator, payout.id);
  assert.equal(released.status, "PENDING");
  const approved = await approvePayout(store, operator, payout.id);
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.approvedBy, operator.userId);

  await expectCode(markPayoutProcessing(store, operator, payout.id), "provider_not_connected", "simulated payouts cannot be processed");
  await expectCode(recordPayoutResult(store, operator, payout.id, { outcome: "paid", providerRef: "fake_ref" }), "provider_not_connected", "simulated payouts can never be PAID");
  assert.equal(((await store.get("payouts", payout.id)) as { status: string }).status, "APPROVED", "stops at approval");
  assert.equal((await ledgerEntries(store, { kind: "payout" })).length, 0, "no payout journal without a real transfer");
  await expectCode(payoutStatement(store, bob, payout.id), "forbidden", "other creators cannot read statements");
  assert.equal((await payoutStatement(store, alice, payout.id)).mode, "simulated");
  assert.equal((await listPayouts(store, bob)).length, 0);
  assert.equal((await listPayouts(store, alice)).length, 1);

  const failedPayout = await recordPayoutResult(store, operator, payout.id, { outcome: "failed", failureReason: "bank details missing (simulated)" });
  assert.equal(failedPayout.status, "FAILED");
  assert.equal((await payoutEligibility(store, { creatorId: creator.id, currency: "KRW", mode: "simulated" })).availableMinor, eligibility.availableMinor, "failed payout releases the reservation");

  // ---------------- live path: needs a confirmed balance AND a live provider ----------------
  // The confirmed balance is seeded by a labelled test journal; in a real deployment only a provider webhook creates it.
  const seedNow = new Date().toISOString();
  await store.transaction((tx) =>
    postJournal(tx, {
      key: "test-seed-live-balance",
      currency: "KRW",
      mode: "live",
      period: periodOf(seedNow),
      lines: [
        { account: ACCOUNTS.clearing, amountMinor: 30_000, kind: "adjustment", creatorId: creator.id },
        { account: ACCOUNTS.payable(creator.id), amountMinor: -30_000, kind: "settlement_creator", creatorId: creator.id },
      ],
    }),
  );
  setPaymentProvider(new SimulatedPaymentProvider());
  const live = await requestPayout(store, alice, { currency: "KRW", mode: "live", idempotencyKey: "alice-live", amountMinor: 20_000 });
  assert.equal(live.mode, "live");
  const liveApproved = await approvePayout(store, operator, live.id);
  assert.equal(liveApproved.status, "APPROVED");
  await expectCode(markPayoutProcessing(store, operator, live.id), "provider_not_connected", "live balance but no live provider");
  await expectCode(recordPayoutResult(store, operator, live.id, { outcome: "paid", providerRef: "ref_1" }), "provider_not_connected", "cannot record PAID without a live provider");
  assert.equal(((await store.get("payouts", live.id)) as { status: string }).status, "APPROVED");

  setPaymentProvider(new ContractTestLiveProvider());
  await expectCode(recordPayoutResult(store, operator, live.id, { outcome: "paid", providerRef: " " }), "validation_failed", "provider ref required");
  const processing = await markPayoutProcessing(store, operator, live.id);
  assert.equal(processing.status, "PROCESSING");
  const paidBefore = (await creatorBalances(store, { creatorId: creator.id, currency: "KRW" })).confirmedPayableMinor;
  const paid = await recordPayoutResult(store, operator, live.id, { outcome: "paid", providerRef: "ref_real_transfer_1" });
  assert.equal(paid.status, "PAID");
  assert.equal(paid.providerRef, "ref_real_transfer_1");
  assert.equal((await recordPayoutResult(store, operator, live.id, { outcome: "paid", providerRef: "ref_real_transfer_1" })).status, "PAID", "recording is idempotent");
  const payoutEntries = await ledgerEntries(store, { kind: "payout" });
  assert.equal(payoutEntries.length, 2, "exactly one payout journal");
  assert.equal(sumEntries(payoutEntries), 0);
  assert.equal((await creatorBalances(store, { creatorId: creator.id, currency: "KRW" })).confirmedPayableMinor, paidBefore - 20_000);

  // a creator suspended / open dispute -> new payout lands ON_HOLD
  await expectCode(fileDispute(store, stranger, { type: "QUALITY", actionId: "disp.report", description: "Output quality dropped after the update" }), "validation_failed", "quality disputes need the filer's own run");
  const quality = await fileDispute(store, stranger, { type: "IP_CLAIM", actionId: "disp.report", description: "Copies proprietary layout and prompts from my product" });
  const heldRequest = await requestPayout(store, alice, { currency: "KRW", mode: "live", idempotencyKey: "alice-live-2", amountMinor: 10_000 });
  assert.equal(heldRequest.status, "ON_HOLD");
  assert.match(heldRequest.holdReason ?? "", /open_dispute/);
  await expectCode(releasePayoutHold(store, operator, heldRequest.id), "conflict", "cannot release while a dispute is open");
  await resolveDispute(store, operator, quality.id, { outcome: "no_action", note: "Claim lacked evidence" });
  assert.equal((await releasePayoutHold(store, operator, heldRequest.id)).status, "PENDING");

  setPaymentProvider(new SimulatedPaymentProvider());

  // ---------------- same checks on real Postgres semantics (PGlite, NOT Supabase) ----------------
  const pg = await openPgliteWithMigration();
  if (pg) {
    try {
      const sql = new SqlNetworkStore(pg.sql);
      const owner = actorOf("pg-owner");
      const c = await registerCreator(sql, owner, { kind: "EXPERT", displayName: "PG", ...terms });
      await sql.insert("payouts", {
        id: "pay_pg_sim",
        creatorId: c.id,
        currency: "KRW",
        mode: "simulated",
        status: "APPROVED",
        amountMinor: 1000,
        thresholdMinor: 100,
        requestedBy: "pg-owner",
        approvedBy: null,
        providerRef: null,
        failureReason: null,
        holdReason: null,
        statement: {},
        idempotencyKey: "pg-sim",
        createdAt: seedNow,
        updatedAt: seedNow,
      });
      await assert.rejects(() => sql.update("payouts", "pay_pg_sim", { status: "PAID", providerRef: "x" }), /check|network_payouts/i, "DB refuses PAID for a simulated payout");
      await assert.rejects(() => sql.update("payouts", "pay_pg_sim", { status: "PAID" }), /check|network_payouts/i, "DB refuses PAID without a provider reference");
      console.log("  postgres (PGlite): PAID guard enforced by CHECK constraint");
    } finally {
      await pg.close();
    }
  } else {
    console.log("  PGlite unavailable: SQL parity skipped (not Supabase either way)");
  }
  void bobCreator;
  console.log("network disputes + payout ok - evidence kept, refunds are adjustments, payouts stop at approval without a live provider");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
