import assert from "node:assert/strict";
import { DEFAULT_BILLING_POLICY, decideBillable, listUsage, planContributions } from "../lib/action-platform/action-network/attribution";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { registerCreator, CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION } from "../lib/action-platform/action-network/creator";
import { networkStore } from "../lib/action-platform/action-network/store";
import { getExecutableAction } from "../lib/action-platform/registry";
import { readExecution } from "../lib/action-platform/runtime";
import type { ActionManifest } from "../lib/action-platform/types";
import { actorOf, breakFixture, fixtureManifest, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };

async function manifestOf(id: string): Promise<ActionManifest> {
  const manifest = await getExecutableAction(id);
  assert.ok(manifest, `${id} must be in the registry after publishing`);
  return manifest;
}

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-attr-");
  const store = networkStore();
  const alice = actorOf("attr-alice");
  const bella = actorOf("attr-bella");
  const reviewer = actorOf("attr-reviewer", "reviewer");
  await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  await registerCreator(store, bella, { kind: "DEVELOPER", displayName: "Bella", ...terms });

  // ---- policy table: success and billable are different questions ----
  const P = DEFAULT_BILLING_POLICY;
  assert.deepEqual(decideBillable({ status: "failed", verified: false, dataMode: "live" }, P), { billable: false, reason: "execution_failed" });
  assert.deepEqual(decideBillable({ status: "succeeded", verified: true, dataMode: "live" }, P), { billable: true, reason: "verified_success" });
  assert.equal(decideBillable({ status: "succeeded", verified: false, dataMode: "live" }, P).billable, false, "unverified success is not billed by default");
  assert.equal(decideBillable({ status: "succeeded", verified: false, dataMode: "live" }, { ...P, failure: "bill_if_unverified_ran" }).billable, true);
  assert.equal(decideBillable({ status: "partial", verified: true, dataMode: "live" }, P).billable, false, "partial not billed by default");
  assert.equal(decideBillable({ status: "partial", verified: true, dataMode: "live" }, { ...P, failure: "bill_partial" }).billable, true);
  assert.equal(decideBillable({ status: "partial", verified: false, dataMode: "live" }, { ...P, failure: "bill_partial" }).billable, false, "bill_partial still needs verification");
  assert.equal(decideBillable({ status: "failed", verified: false, dataMode: "live" }, { ...P, failure: "bill_partial" }).billable, false, "a failed run is never billable");
  assert.deepEqual(decideBillable({ status: "succeeded", verified: true, dataMode: "fixture" }, P), { billable: false, reason: "fixture_data_not_billable" });
  assert.equal(decideBillable({ status: "succeeded", verified: true, dataMode: "fixture" }, { ...P, billFixtureData: true }).billable, true);

  // ---- free Actions are still tracked, against a real execution ----
  const freeA = await publishNetworkAction(store, alice, reviewer, { id: "attr.free-a" });
  const freeB = await publishNetworkAction(store, bella, reviewer, { id: "attr.free-b" });
  const manifestA = await manifestOf("attr.free-a");

  const first = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k1" });
  assert.equal(first.outcome, "executed", JSON.stringify(first));
  if (first.outcome !== "executed") return;
  assert.equal(first.usage.billable, false);
  assert.equal(first.usage.billableReason, "free_action");
  assert.equal(first.usage.execStatus, "succeeded");
  assert.equal(first.usage.verifyStatus, "verified");
  assert.equal(first.usage.creatorId, freeA.creatorId);
  assert.equal(first.usage.actionVersion, "1.0.0");
  assert.ok(first.usage.licenseId, "usage points at the license it ran under");
  assert.equal(first.usage.pricePlanId, null);
  assert.equal(first.charge, null, "free run creates no charge");
  const stored = await readExecution(first.usage.executionId!);
  assert.ok(stored && stored.verified && stored.status === "succeeded", "usage references a real, verified execution record");

  // ---- retry / replay never produces a second row ----
  const again = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k1" });
  assert.equal(again.outcome, "replayed");
  if (again.outcome === "replayed") assert.equal(again.usage.id, first.usage.id);
  const concurrent = await Promise.all([1, 2, 3].map(() => executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k1" })));
  assert.ok(concurrent.every((r) => r.outcome === "replayed" || r.outcome === "executed"));
  assert.equal((await listUsage(store, { userId: "attr-user", actionId: "attr.free-a" })).length, 1, "retries and concurrent calls keep exactly one usage row");
  const differentKey = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k2" });
  assert.equal(differentKey.outcome, "executed");
  assert.equal((await listUsage(store, { userId: "attr-user", actionId: "attr.free-a" })).length, 2, "a new run key is a new run");

  // ---- failed run: tracked, never billable; a later good retry gets the bare key ----
  await breakFixture("attr.free-a");
  const failed = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k3" });
  assert.equal(failed.outcome, "executed");
  if (failed.outcome === "executed") {
    assert.equal(failed.usage.execStatus, "failed");
    assert.equal(failed.usage.billable, false);
    assert.equal(failed.usage.billableReason, "execution_failed");
    assert.ok(failed.usage.idempotencyKey.endsWith("#f1"));
  }
  await fixtureManifest({ id: "attr.free-a" });
  const healed = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k3" });
  assert.equal(healed.outcome, "executed", "a failed attempt does not block the retry");
  if (healed.outcome === "executed") {
    assert.equal(healed.usage.execStatus, "succeeded");
    assert.ok(!healed.usage.idempotencyKey.includes("#f"));
  }
  const afterHeal = await executeNetworkAction({ store, userId: "attr-user", manifest: manifestA, input: {}, clientKey: "k3" });
  assert.equal(afterHeal.outcome, "replayed", "once settled, the run key is closed");
  const k3 = (await listUsage(store, { userId: "attr-user", actionId: "attr.free-a" })).filter((u) => u.idempotencyKey.startsWith("run:attr-user:direct:attr.free-a:k3"));
  assert.equal(k3.length, 2, "one failed attempt + one settled success, nothing more");

  // ---- Phase 13 style plan: one usage per node, per-Action contributions across creators ----
  const manifestB = await manifestOf("attr.free-b");
  const planId = "plan-attr-1";
  for (const [nodeId, manifest] of [["n1", manifestA], ["n2", manifestB]] as const) {
    const run = await executeNetworkAction({ store, userId: "attr-user", manifest, input: {}, planId, nodeId });
    assert.equal(run.outcome, "executed");
  }
  const contributions = await planContributions(store, planId);
  assert.equal(contributions.contributions.length, 2);
  assert.deepEqual(contributions.contributions.map((c) => c.nodeId).sort(), ["n1", "n2"]);
  assert.deepEqual(new Set(contributions.creators), new Set([freeA.creatorId, freeB.creatorId]), "each Action's own creator is attributed");
  assert.ok(contributions.contributions.every((c) => c.executionId && c.licenseId && c.actionVersion === "1.0.0"));

  // ---- not listed on the network: legacy pass-through, no network rows ----
  const legacy = await getExecutableAction("research.sector-brief");
  if (legacy) {
    const before = (await listUsage(store, {})).length;
    const pass = await executeNetworkAction({ store, userId: "attr-user", manifest: legacy, input: {} }).catch(() => null);
    if (pass) {
      assert.equal(pass.outcome, "passthrough");
      assert.equal((await listUsage(store, {})).length, before, "legacy Actions are not network-billable and write no network usage");
    }
  }

  console.log("network attribution ok - usage events, retry idempotency, failed-run policy, plan contributions");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
