import assert from "node:assert/strict";
import { approveRun } from "../lib/action-platform/action-network/attribution";
import { SimulatedPaymentProvider, refundCharge, setPaymentProvider } from "../lib/action-platform/action-network/billing";
import { creatorDashboard } from "../lib/action-platform/action-network/dashboard";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { getPublication } from "../lib/action-platform/action-network/publishing";
import { networkStore } from "../lib/action-platform/action-network/store";
import type { ActionManifest } from "../lib/action-platform/types";
import { getExecutableAction } from "../lib/action-platform/registry";
import { actorOf, breakFixture, fixtureManifest, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const BILL_FIXTURE = { failure: "never_bill_failed", billFixtureData: true } as const;

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-dash-");
  const store = networkStore();
  const alice = actorOf("dash-alice");
  const bella = actorOf("dash-bella");
  const reviewer = actorOf("dash-reviewer", "reviewer");
  const aliceCreator = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  await registerCreator(store, bella, { kind: "DEVELOPER", displayName: "Bella", ...terms });
  const sim = new SimulatedPaymentProvider({ feeBps: 300 });
  setPaymentProvider(sim);

  // empty dashboard is honest, not padded
  const empty = await creatorDashboard(store, alice);
  assert.equal(empty.totals.runs, 0);
  assert.equal(empty.totals.successRate, null, "no runs -> no rate, not 0% or 100%");
  assert.deepEqual(empty.revenue, []);

  await publishNetworkAction(store, alice, reviewer, { id: "dash.free" });
  await publishNetworkAction(store, alice, reviewer, { id: "dash.paid", priceMinor: 4000 });
  await publishNetworkAction(store, bella, reviewer, { id: "dash.bella", priceMinor: 9000 });
  const free = (await getExecutableAction("dash.free")) as ActionManifest;
  const paid = (await getExecutableAction("dash.paid")) as ActionManifest;
  const bellaAction = (await getExecutableAction("dash.bella")) as ActionManifest;

  const users = ["dash-u1", "dash-u2", "dash-u3"];
  for (const user of users) {
    for (const id of ["dash.paid", "dash.bella"]) {
      const license = await getLicense(store, id, "1.0.0");
      await acceptLicense(store, actorOf(user), license!.id);
    }
  }

  let freeRuns = 0;
  for (const user of users) {
    const run = await executeNetworkAction({ store, userId: user, manifest: free, input: {}, clientKey: `f-${user}` });
    assert.equal(run.outcome, "executed");
    freeRuns += 1;
  }
  const paidCharges: string[] = [];
  for (const user of ["dash-u1", "dash-u2"]) {
    const { approval } = await approveRun(store, actorOf(user), { actionId: "dash.paid" });
    const run = await executeNetworkAction({ store, userId: user, manifest: paid, input: {}, clientKey: `p-${user}`, approvalId: approval.id, policy: BILL_FIXTURE });
    assert.equal(run.outcome, "executed");
    if (run.outcome === "executed") paidCharges.push(run.charge!.id);
  }
  // one genuinely failing run
  await breakFixture("dash.paid");
  const { approval: failApproval } = await approveRun(store, actorOf("dash-u3"), { actionId: "dash.paid" });
  const failing = await executeNetworkAction({ store, userId: "dash-u3", manifest: paid, input: {}, clientKey: "p-fail", approvalId: failApproval.id, policy: BILL_FIXTURE });
  assert.equal(failing.outcome === "executed" && failing.usage.execStatus, "failed");
  await fixtureManifest({ id: "dash.paid" });
  // Bella's revenue must never show up for Alice
  const { approval: bellaApproval } = await approveRun(store, actorOf("dash-u1"), { actionId: "dash.bella" });
  await executeNetworkAction({ store, userId: "dash-u1", manifest: bellaAction, input: {}, clientKey: "b1", approvalId: bellaApproval.id, policy: BILL_FIXTURE });
  await refundCharge(store, sim, { chargeId: paidCharges[0]!, amountMinor: 1000, reason: "quality", idempotencyKey: "dash-rf", actorId: "dash-operator" });

  const dash = await creatorDashboard(store, alice);
  assert.equal(dash.creator.id, aliceCreator.id);
  assert.equal(dash.totals.runs, freeRuns + 2 + 1, "3 free + 2 paid ok + 1 failed paid");
  assert.equal(dash.totals.successRate, Math.round((5 / 6) * 10_000) / 10_000);
  assert.equal(dash.totals.verifyRate, Math.round((5 / 6) * 10_000) / 10_000);
  assert.equal(dash.totals.uniqueUsers, 3);
  assert.equal(dash.totals.billableRuns, 2, "free runs are tracked but not billable");
  const freeStats = dash.actions.find((a) => a.actionId === "dash.free")!;
  const paidStats = dash.actions.find((a) => a.actionId === "dash.paid")!;
  assert.equal(freeStats.runs, 3);
  assert.equal(paidStats.runs, 3);
  assert.equal(paidStats.uniqueUsers, 3);
  assert.equal(paidStats.versions[0]?.netRevenueMinor.KRW, 4000 + 4000 - 1000, "captured minus refunded");
  assert.ok(paidStats.trend.length >= 1 && paidStats.trend[0]!.runs === 3);
  assert.ok(!dash.actions.some((a) => a.actionId === "dash.bella"), "another creator's Action is not in my dashboard");
  assert.ok(paidStats.trust === null || /not a safety certificate/.test(paidStats.trust.note));

  const bucket = dash.revenue.find((b) => b.currency === "KRW" && b.mode === "simulated")!;
  assert.equal(bucket.confidence, "estimated");
  assert.equal(bucket.grossMinor, 8000);
  assert.equal(bucket.refundsMinor, 1000);
  assert.equal(bucket.feesMinor, 240, "2 x round(4000 * 300 / 10000)");
  assert.equal(bucket.netMinor, 8000 - 1000 - 240);
  assert.ok(!dash.revenue.some((b) => b.mode === "live"), "no live revenue is ever invented");
  assert.deepEqual(dash.payouts, { paidMinor: {}, pendingMinor: {} });
  assert.ok(dash.notes.some((note) => /SIMULATED/.test(note)));
  assert.ok(dash.notes.some((note) => /No provider-confirmed/.test(note)));

  // ---- isolation ----
  const bellaDash = await creatorDashboard(store, bella);
  assert.equal(bellaDash.totals.runs, 1);
  assert.deepEqual(bellaDash.actions.map((a) => a.actionId), ["dash.bella"]);
  assert.equal(bellaDash.revenue.find((b) => b.mode === "simulated")?.grossMinor, 9000);
  assert.equal(JSON.stringify(dash).includes("dash.bella"), false, "no trace of another creator in the payload");
  assert.equal(/dash-u[123]/.test(JSON.stringify(dash)), false, "consumer identities are never exposed");
  await assert.rejects(() => creatorDashboard(store, actorOf("dash-u1")), (error: unknown) => isNetworkError(error) && error.code === "forbidden");

  // ---- version performance ----
  const v2 = await publishNetworkAction(store, alice, reviewer, { id: "dash.free", version: "1.1.0" });
  const v2Manifest = (await getPublication(store, v2.id))!.manifest as unknown as ActionManifest;
  const run2 = await executeNetworkAction({ store, userId: "dash-u1", manifest: v2Manifest, input: {}, clientKey: "v2-run" });
  assert.equal(run2.outcome, "executed");
  const dash2 = await creatorDashboard(store, alice);
  const versions = dash2.actions.find((a) => a.actionId === "dash.free")!.versions;
  assert.deepEqual(versions.map((v) => [v.version, v.runs]), [["1.0.0", 3], ["1.1.0", 1]]);

  console.log("network dashboard ok - real counts, estimated vs confirmed revenue, creator isolation, version stats");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
