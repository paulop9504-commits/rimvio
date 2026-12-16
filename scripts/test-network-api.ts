/**
 * Calls the REAL Next route modules (identity, JSON, status mapping) over the Phase 14 store.
 * Identity here is the dev-actor header, which only works with RIMVIO_NETWORK_DEV_ACTOR=1 outside production.
 */
import assert from "node:assert/strict";
import * as networkRoute from "../app/api/platform/network/[...path]/route";
import * as webhookRoute from "../app/api/platform/network-webhooks/payment/route";
import { SimulatedPaymentProvider, setPaymentProvider, signWebhookBody } from "../lib/action-platform/action-network/billing";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { networkStore } from "../lib/action-platform/action-network/store";
import { getExecutableAction } from "../lib/action-platform/registry";
import { fixtureManifest, tempPlatformRoot } from "./network-test-support";

type Json = Record<string, any>;

async function call(method: string, path: string, who: string | null, body?: unknown): Promise<{ status: number; json: Json }> {
  const url = `http://localhost/api/platform/network/${path}`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (who) headers["x-rimvio-dev-actor"] = who;
  const request = new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const handler = (networkRoute as Record<string, (request: Request, ctx: { params: Promise<{ path: string[] }> }) => Promise<Response>>)[method]!;
  const response = await handler(request, { params: Promise.resolve({ path: path.split("?")[0]!.split("/") }) });
  return { status: response.status, json: (await response.json()) as Json };
}

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-api-");
  process.env.RIMVIO_NETWORK_DEV_ACTOR = "1";
  process.env.RIMVIO_NETWORK_REVIEWER_IDS = "api-rev";
  process.env.RIMVIO_NETWORK_OPERATOR_IDS = "api-op";
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));
  const alice = "api-alice";
  const bob = "api-bob";

  assert.equal((await call("GET", "me", null)).status, 401, "no identity -> 401");
  assert.equal((await call("GET", "me", "x".repeat(3))).status, 200);
  const me = await call("GET", "me", alice);
  assert.equal(me.json.provider.mode, "simulated");
  assert.match(me.json.provider.label, /시뮬레이션/);
  assert.equal(me.json.provider.realMoney, false);
  assert.equal(me.json.creator, null);

  const noTerms = await call("POST", "creators", alice, { kind: "EXPERT", displayName: "Alice" });
  assert.equal(noTerms.status, 422);
  const reg = await call("POST", "creators", alice, { kind: "EXPERT", displayName: "Alice", acceptTerms: true });
  assert.equal(reg.status, 201);
  const again = await call("POST", "creators", alice, { kind: "EXPERT", displayName: "Alice again", acceptTerms: true });
  assert.equal(again.json.creator.id, reg.json.creator.id, "one creator per user: registering again returns the same creator");
  assert.equal(again.json.creator.displayName, "Alice", "re-registering does not overwrite the profile");

  // ---- publish through HTTP ----
  const manifest = await fixtureManifest({ id: "api.report", tags: ["xlsx", "spreadsheet"] });
  const draft = await call("POST", "publications", alice, { manifest });
  assert.equal(draft.status, 201, JSON.stringify(draft.json));
  const pubId = draft.json.publication.id as string;
  assert.equal((await call("POST", "licenses", alice, { actionId: "api.report", version: "1.0.0", kind: "PAID_PER_EXECUTION", commercialUse: true, termsText: "Per run. Output may be used commercially." })).status, 201);
  assert.equal((await call("POST", "prices", alice, { actionId: "api.report", currency: "KRW", unit: "per_execution", amountMinor: 4000, minMinor: 3000, maxMinor: 5000 })).status, 201);
  assert.equal((await call("POST", `publications/${pubId}/validate`, alice, {})).status, 200);
  assert.equal((await call("POST", `publications/${pubId}/verify`, bob, {})).status, 403, "foreign verify refused");
  const verified = await call("POST", `publications/${pubId}/verify`, alice, {});
  assert.equal(verified.json.publication.state, "VERIFIED");
  assert.equal((await call("POST", `publications/${pubId}/review`, alice, { decision: "approve", note: "self" })).status, 403);
  assert.equal((await call("POST", `publications/${pubId}/publish`, alice, {})).status, 409, "publish before review");
  assert.equal((await call("POST", `publications/${pubId}/review`, "api-rev", { decision: "approve", note: "ok" })).status, 200);
  assert.equal((await call("POST", `publications/${pubId}/publish`, alice, {})).json.publication.state, "PUBLISHED");
  assert.equal((await call("GET", `publications/${pubId}`, bob)).status, 403, "other users cannot read the draft manifest");

  // ---- Hub as another user ----
  const listings = await call("GET", "listings", bob);
  assert.equal(listings.json.listings.length, 1);
  const listing = listings.json.listings[0];
  assert.equal(listing.price.maxMinor, 5000);
  assert.equal(listing.access.allowed, false);
  assert.equal(listing.access.code, "license_invalid");
  assert.equal(listing.trust === null || listing.trust.safetyCertificate === false, true);
  assert.ok(!("manifest" in listing), "listing never carries the raw manifest");
  assert.equal(listing.creator.displayName, "Alice");
  assert.ok(!("userId" in listing.creator), "public profile hides the user id");
  const detail = await call("GET", "listings/api.report", bob);
  assert.match(detail.json.listing.license.termsText, /commercially/);
  assert.equal((await call("GET", "listings?q=nomatch", bob)).json.listings.length, 0);

  assert.equal((await call("POST", "approvals", bob, { actionId: "api.report" })).status >= 400, false, "approval can be requested; run still needs license");
  await call("POST", `licenses/${detail.json.listing.license.id}/accept`, bob, {});
  const quote = await call("POST", "quote", bob, { actionId: "api.report" });
  assert.equal(quote.json.allowed, true);
  assert.equal(quote.json.quote.maxMinor, 5000);
  const approval = await call("POST", "approvals", bob, { actionId: "api.report" });
  assert.equal(approval.status, 201);
  assert.equal(approval.json.quote.amountMinor, 4000);

  // ---- an Agent run over the same store, then the money views ----
  const store = networkStore();
  const exec = await executeNetworkAction({
    store,
    userId: bob,
    manifest: (await getExecutableAction("api.report"))!,
    input: {},
    clientKey: "api1",
    approvalId: approval.json.approval.id,
    policy: { failure: "never_bill_failed", billFixtureData: true },
  });
  assert.equal(exec.outcome, "executed");
  const usage = await call("GET", "usage", bob);
  assert.equal(usage.json.usage.length, 1);
  assert.equal((await call("GET", "usage", alice)).json.usage.length, 0, "creators do not see consumer usage");
  const board = await call("GET", "dashboard", alice);
  assert.equal(board.status, 200);
  assert.equal(board.json.dashboard.totals.billableRuns, 1);
  assert.equal(board.json.dashboard.revenue[0].confidence, "estimated", "simulated money is labelled as an estimate");
  assert.equal((await call("GET", "dashboard", bob)).status, 403, "no dashboard without being a creator");

  // ---- disputes + payouts over HTTP ----
  const dispute = await call("POST", "disputes", bob, { type: "WRONG_BILLING", usageId: usage.json.usage[0].id, description: "Charged although I only needed a sample" });
  assert.equal(dispute.status, 201);
  assert.equal((await call("GET", "disputes", alice)).json.disputes[0].filedBy, null);
  assert.equal((await call("POST", `disputes/${dispute.json.dispute.id}/resolve`, alice, { outcome: "reject", note: "n" })).status, 403);
  assert.equal((await call("POST", `disputes/${dispute.json.dispute.id}/note`, "api-op", { note: "looking" })).json.dispute.status, "INVESTIGATING");
  assert.equal((await call("POST", `disputes/${dispute.json.dispute.id}/resolve`, "api-op", { outcome: "no_action", note: "valid charge" })).json.dispute.status, "RESOLVED_NO_ACTION");
  const payouts = await call("GET", "payouts", alice);
  assert.equal(payouts.json.eligibility.status, "NOT_ELIGIBLE");
  assert.equal(payouts.json.provider.mode, "simulated");
  assert.equal((await call("POST", "payouts", alice, { currency: "KRW", mode: "simulated", idempotencyKey: "k1" })).status, 422, "below threshold");
  assert.equal((await call("POST", "splits", alice, { scope: "global", creatorBps: 5000 })).status, 403);
  assert.equal((await call("POST", "splits", "api-op", { scope: "global", creatorBps: 7000 })).status, 201);
  assert.equal((await call("GET", "nope", alice)).status, 404);

  // ---- webhook: signature is the only identity ----
  const body = JSON.stringify({ id: "evt_1", type: "charge.captured", chargeId: "x" });
  const unsigned = await webhookRoute.POST(new Request("http://localhost/api/platform/network-webhooks/payment", { method: "POST", body }));
  assert.equal(unsigned.status, 401, "no secret configured -> rejected");
  process.env.RIMVIO_PAYMENT_WEBHOOK_SECRET = "api-test-secret";
  const forged = await webhookRoute.POST(new Request("http://localhost/x", { method: "POST", body, headers: { "x-rimvio-signature": "sha256=deadbeef" } }));
  assert.equal(forged.status, 401, "bad signature -> rejected");
  const signed = await webhookRoute.POST(new Request("http://localhost/x", { method: "POST", body, headers: { "x-rimvio-signature": signWebhookBody(body, "api-test-secret") } }));
  assert.equal(signed.status, 200);
  assert.equal(((await signed.json()) as Json).status, "processed");
  const events = await networkStore().find("webhookEvents", {});
  assert.equal(events[0]?.outcome, "unknown_charge", "a signed webhook for an unknown charge is recorded and changes nothing");
  assert.equal((await networkStore().find("charges", {})).filter((row) => row.providerMode === "live").length, 0, "no charge was ever live");

  console.log("network api ok - real route handlers: identity, ownership, role gates, honest provider label, webhook signature");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
