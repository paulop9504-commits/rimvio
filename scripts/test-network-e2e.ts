/**
 * Phase 14-H: one numbered end-to-end walk through the Action Network (items 1-17 of the acceptance list; item 18,
 * the Phase 9-13 + Paint regression, is the rest of the `test:network-phase14` chain).
 * Real runtime and real file/SQL stores; Actions run on labelled fixture data; the payment provider is the explicit
 * SimulatedPaymentProvider (no money moves) or NotConnectedProvider. Nothing here is a live provider.
 */
import assert from "node:assert/strict";
import { approveRun, listUsage } from "../lib/action-platform/action-network/attribution";
import { NotConnectedProvider, SimulatedPaymentProvider, refundCharge, setPaymentProvider, paymentProvider } from "../lib/action-platform/action-network/billing";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { creatorDashboard } from "../lib/action-platform/action-network/dashboard";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { ledgerEntries, sumEntries } from "../lib/action-platform/action-network/ledger";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { changePublicationStanding, submitPublication, validatePublication, verifyPublication } from "../lib/action-platform/action-network/publishing";
import { defineLicense } from "../lib/action-platform/action-network/licensing";
import { setSplitPolicy } from "../lib/action-platform/action-network/revenue";
import { networkStore } from "../lib/action-platform/action-network/store";
import { buildCompositionCatalog, planComposition } from "../lib/action-platform/action-composition";
import { getExecutableAction } from "../lib/action-platform/registry";
import { actorOf, fixtureManifest, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const BILL = { failure: "never_bill_failed", billFixtureData: true } as const;
function item(label: string): void {
  console.log(`  ok - ${label}`);
}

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

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-e2e-");
  const store = networkStore();
  const alice = actorOf("e2e-alice");
  const bella = actorOf("e2e-bella");
  const reviewer = actorOf("e2e-reviewer", "reviewer");
  const operator = actorOf("e2e-operator", "operator");
  const userB = actorOf("e2e-user-b");
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));
  await setSplitPolicy(store, operator, { scope: "global", creatorBps: 7000 });

  // 1. creator registers (terms accepted, status active)
  await expectCode(registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", acceptedTermsVersion: "old", acceptedTermsHash: "bad" }), "validation_failed", "stale terms");
  const aliceC = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  const bellaC = await registerCreator(store, bella, { kind: "DEVELOPER", displayName: "Bella", ...terms });
  assert.equal(aliceC.status, "active");
  item("creator registers (terms version + hash recorded)");

  // 2. an Action that fails real verification never gets published
  const bad = await submitPublication(store, alice, { manifest: await fixtureManifest({ id: "e2e.broken", failVerification: true }) });
  await defineLicense(store, alice, { actionId: "e2e.broken", version: "1.0.0", kind: "FREE", termsText: "Free to use; no warranty." });
  await validatePublication(store, alice, bad.id);
  const failed = await verifyPublication(store, alice, bad.id);
  assert.equal(failed.state, "REJECTED");
  assert.equal(await getExecutableAction("e2e.broken"), null);
  item("failing verification -> REJECTED, never reaches the Hub");

  // 3. verified Actions publish (free + paid)
  const free = await publishNetworkAction(store, bella, reviewer, { id: "e2e.free", tags: ["xlsx", "spreadsheet"] });
  const paid = await publishNetworkAction(store, alice, reviewer, { id: "e2e.paid", tags: ["xlsx", "spreadsheet", "verify"], priceMinor: 5000, minMinor: 4000, maxMinor: 6000 });
  assert.equal(free.state, "PUBLISHED");
  assert.equal(paid.state, "PUBLISHED");
  assert.ok(paid.verification?.executionId, "publishing evidence = real verified execution");
  item("verified Actions publish (free by Bella, paid by Alice)");

  // 4 + 5. user B's agent discovers it, with license / compatibility / price facts
  const catalog = await buildCompositionCatalog({ network: { userId: userB.userId } });
  const paidEntry = catalog.entries.find((entry) => entry.actionId === "e2e.paid")!;
  assert.ok(paidEntry && catalog.entries.some((entry) => entry.actionId === "e2e.free"), "Phase 13 discovery sees network Actions");
  assert.equal(paidEntry.network?.licenseKind, "PAID_PER_EXECUTION");
  assert.equal(paidEntry.network?.maxMinor, 6000);
  assert.equal(paidEntry.network?.allowed, false, "license not yet accepted -> not usable");
  assert.equal(paidEntry.network?.code, "license_invalid");
  const planned = planComposition({ projectId: "e2e", goal: "엑셀 표 만들고 검증해줘", catalog: catalog.entries });
  assert.ok(planned.ranked.some((row) => row.actionId === "e2e.free"));
  item("user B's agent finds the Action; license + compatibility + price range shown");

  await acceptLicense(store, userB, (await getLicense(store, "e2e.paid", "1.0.0"))!.id);
  await acceptLicense(store, userB, (await getLicense(store, "e2e.free", "1.0.0"))!.id);
  const afterConsent = await buildCompositionCatalog({ network: { userId: userB.userId } });
  assert.equal(afterConsent.entries.find((entry) => entry.actionId === "e2e.paid")?.network?.allowed, true);

  // 6. free run: real execution, not billable, no charge
  const freeManifest = (await getExecutableAction("e2e.free"))!;
  const freeRun = await executeNetworkAction({ store, userId: userB.userId, manifest: freeManifest, input: {}, clientKey: "f1", policy: BILL });
  assert.equal(freeRun.outcome, "executed");
  if (freeRun.outcome === "executed") {
    assert.equal(freeRun.usage.billable, false);
    assert.equal(freeRun.usage.billableReason, "free_action");
    assert.ok(freeRun.execution?.verified);
    assert.equal(freeRun.charge, null);
  }
  item("free Action runs for real, no charge");

  // 7 + 8. paid run asks for approval; without it nothing runs
  const paidManifest = (await getExecutableAction("e2e.paid"))!;
  const noApproval = await executeNetworkAction({ store, userId: userB.userId, manifest: paidManifest, input: {}, clientKey: "p1", policy: BILL });
  assert.equal(noApproval.outcome, "needs_approval");
  if (noApproval.outcome === "needs_approval") assert.deepEqual([noApproval.quote.minMinor, noApproval.quote.maxMinor], [4000, 6000]);
  assert.equal((await listUsage(store, { actionId: "e2e.paid" })).length, 0);
  assert.equal((await store.find("charges", { actionId: "e2e.paid" })).length, 0);
  item("paid Action shows its cost range and asks for approval");
  item("without approval: no execution, no usage, no charge");

  // 17 (early half). no provider connected: even an approved paid run can never become "captured"
  const { approval } = await approveRun(store, userB, { actionId: "e2e.paid" });
  setPaymentProvider(new NotConnectedProvider("e2e: nothing connected"));
  const stuck = await executeNetworkAction({ store, userId: userB.userId, manifest: paidManifest, input: {}, clientKey: "p1", approvalId: approval.id, policy: BILL });
  assert.equal(stuck.outcome, "blocked");
  assert.equal((await store.find("charges")).filter((row) => row.status === "CAPTURED").length, 0);
  assert.equal(paymentProvider().mode, "not_connected");
  item("no provider connected: paid run is blocked, nothing is ever CAPTURED/PAID");
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));

  // 9. approval -> real execution record -> charge (simulated, labelled)
  const ran = await executeNetworkAction({ store, userId: userB.userId, manifest: paidManifest, input: {}, clientKey: "p1", approvalId: approval.id, policy: BILL });
  assert.equal(ran.outcome, "executed");
  if (ran.outcome !== "executed") return;
  assert.ok(ran.execution?.verified && ran.usage.executionId);
  assert.equal(ran.usage.amountMinor, 5000);
  assert.equal(ran.charge?.status, "CAPTURED");
  assert.equal(ran.charge?.providerMode, "simulated", "never labelled live");
  item("approval -> real verified execution record -> usage -> simulated capture");

  // 10. retry never double-bills
  const retry = await executeNetworkAction({ store, userId: userB.userId, manifest: paidManifest, input: {}, clientKey: "p1", approvalId: approval.id, policy: BILL });
  assert.equal(retry.outcome, "replayed");
  assert.equal((await store.find("charges", { actionId: "e2e.paid" })).filter((row) => row.status === "CAPTURED").length, 1);
  item("retry replays the first result; billed exactly once");

  // 11. multi-Action contributions: both creators' Actions in one plan are attributed separately
  const plan = "e2e-plan-1";
  const first = await executeNetworkAction({ store, userId: userB.userId, manifest: freeManifest, input: {}, planId: plan, nodeId: "n1", clientKey: "m1", policy: BILL });
  const a2 = await approveRun(store, userB, { actionId: "e2e.paid", planId: plan, nodeId: "n2" });
  const second = await executeNetworkAction({ store, userId: userB.userId, manifest: paidManifest, input: {}, planId: plan, nodeId: "n2", clientKey: "m1", approvalId: a2.approval.id, policy: BILL });
  assert.equal(first.outcome, "executed");
  assert.equal(second.outcome, "executed");
  const contributions = await listUsage(store, { planId: plan });
  assert.equal(contributions.length, 2);
  assert.deepEqual(new Set(contributions.map((row) => row.creatorId)), new Set([aliceC.id, bellaC.id]));
  assert.equal(contributions.filter((row) => row.billable).length, 1, "only the paid Action's creator is billed");
  item("multi-Action plan: each creator gets their own attributed usage");

  // 12. refund -> adjustment entries; nothing deleted
  const charge = ran.charge!;
  const rowsBefore = (await ledgerEntries(store, {})).length;
  const refund = await refundCharge(store, paymentProvider(), { chargeId: charge.id, amountMinor: 2000, reason: "e2e quality refund", idempotencyKey: "e2e-r1", actorId: operator.userId });
  assert.ok(refund.entries.length >= 2);
  const rowsAfter = await ledgerEntries(store, {});
  assert.ok(rowsAfter.length > rowsBefore);
  assert.equal(sumEntries(rowsAfter), 0);
  assert.ok(await store.get("usageEvents", ran.usage.id), "usage record still exists");
  await assert.rejects(() => store.update("ledger", rowsAfter[0]!.id, { amountMinor: 1 }), /append-only/, "ledger rows cannot be edited");
  item("refund is a new adjusting journal; the ledger stays balanced and append-only");

  // 13 + 14. creators see only their own revenue; no cross-creator access
  const aliceBoard = await creatorDashboard(store, alice);
  const bellaBoard = await creatorDashboard(store, bella);
  assert.ok(aliceBoard.actions.every((row) => ["e2e.paid", "e2e.broken"].includes(row.actionId)));
  assert.ok(bellaBoard.actions.every((row) => row.actionId === "e2e.free"));
  assert.ok(aliceBoard.revenue.length > 0, "Alice has revenue");
  assert.equal(bellaBoard.revenue.reduce((sum, bucket) => sum + bucket.grossMinor, 0), 0, "Bella's free Action earned nothing and sees no one else's money");
  assert.equal(aliceBoard.creator.id, aliceC.id);
  await expectCode(creatorDashboard(store, userB), "forbidden", "non-creators have no dashboard");
  await expectCode(changePublicationStanding(store, bella, paid.id, "DEPRECATED", "not mine"), "forbidden", "foreign publication");
  await expectCode(setSplit(store, bella), "forbidden", "creators cannot set revenue splits");
  item("each creator sees only their own revenue; foreign publication/split actions are refused");

  // 16. new version -> old usage keeps the old version + price plan
  const v1Usage = (await listUsage(store, { userId: userB.userId, actionId: "e2e.paid" }))[0]!;
  const v11 = await publishNetworkAction(store, alice, reviewer, { id: "e2e.paid", version: "1.1.0", priceMinor: 7000, minMinor: 6000, maxMinor: 8000, tags: ["xlsx", "spreadsheet", "verify"] });
  assert.equal(v11.state, "PUBLISHED");
  const stored = (await listUsage(store, { userId: userB.userId, actionId: "e2e.paid" })).find((row) => row.id === v1Usage.id)!;
  assert.equal(stored.actionVersion, "1.0.0");
  assert.equal(stored.pricePlanId, v1Usage.pricePlanId);
  assert.equal(stored.amountMinor, 5000);
  const latest = (await getExecutableAction("e2e.paid"))!;
  assert.equal(latest.version, "1.1.0");
  await acceptLicense(store, userB, (await getLicense(store, "e2e.paid", "1.1.0"))!.id);
  const a3 = await approveRun(store, userB, { actionId: "e2e.paid" });
  const run11 = await executeNetworkAction({ store, userId: userB.userId, manifest: latest, input: {}, clientKey: "v11", approvalId: a3.approval.id, policy: BILL });
  assert.equal(run11.outcome, "executed");
  if (run11.outcome === "executed") {
    assert.equal(run11.usage.actionVersion, "1.1.0");
    assert.equal(run11.usage.amountMinor, 7000);
    assert.notEqual(run11.usage.pricePlanId, v1Usage.pricePlanId);
  }
  item("a new version leaves earlier executions on their original version and price plan");

  // 15. security-blocked versions never run
  await changePublicationStanding(store, reviewer, v11.id, "SUSPENDED", "security incident");
  const a4 = await approveRun(store, userB, { actionId: "e2e.paid" }).catch(() => null);
  const before = (await listUsage(store, {})).length;
  const blocked = await executeNetworkAction({ store, userId: userB.userId, manifest: latest, input: {}, clientKey: "v11b", approvalId: a4?.approval.id });
  assert.equal(blocked.outcome, "blocked");
  assert.equal((await listUsage(store, {})).length, before);
  const catalogAfter = await buildCompositionCatalog({ network: { userId: userB.userId } });
  assert.ok(!catalogAfter.entries.some((entry) => entry.actionId === "e2e.paid" && entry.network?.allowed && entry.version === "1.1.0"));
  item("a suspended version is blocked and excluded from discovery");

  console.log("network e2e ok - acceptance items 1-17 asserted above (item 18, the Phase 9-13 + Paint regression, runs in the chain)");
}

async function setSplit(store: ReturnType<typeof networkStore>, actor: ReturnType<typeof actorOf>): Promise<unknown> {
  return setSplitPolicy(store, actor, { scope: "global", creatorBps: 5000 });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
