import assert from "node:assert/strict";
import { registerCreator, CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION } from "../lib/action-platform/action-network/creator";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { acceptLicense, checkLicense, defineLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { activePrice, listPricePlans, quoteFor, setPrice } from "../lib/action-platform/action-network/pricing";
import { submitPublication } from "../lib/action-platform/action-network/publishing";
import { networkStore } from "../lib/action-platform/action-network/store";
import { LICENSE_KINDS } from "../lib/action-platform/action-network/types";
import { actorOf, fixtureManifest, tempPlatformRoot } from "./network-test-support";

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

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const TEXT = "Per-run license. Output may be used commercially. No resale of the Action itself.";

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-license-");
  const store = networkStore();
  const alice = actorOf("lic-alice");
  const mallory = actorOf("lic-mallory");
  const bob = actorOf("lic-bob");
  const carol = actorOf("lic-carol");
  await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  await registerCreator(store, mallory, { kind: "DEVELOPER", displayName: "Mallory", ...terms });

  // ---- every license kind can be defined, with its flags ----
  for (const kind of LICENSE_KINDS) {
    const id = `lic.kind-${kind.toLowerCase().replaceAll("_", "-")}`;
    await submitPublication(store, alice, { manifest: await fixtureManifest({ id }) });
    const license = await defineLicense(store, alice, {
      actionId: id,
      version: "1.0.0",
      kind,
      commercialUse: kind !== "FREE",
      redistribution: false,
      modification: kind === "ENTERPRISE_LICENSE",
      scope: "KR only",
      termDays: kind === "SUBSCRIPTION" ? 30 : null,
      termsText: TEXT,
      allowedUserIds: kind === "PRIVATE" ? ["lic-bob"] : [],
    });
    assert.equal(license.kind, kind);
    assert.equal(license.scope, "KR only");
    assert.equal(license.commercialUse, kind !== "FREE");
    assert.equal(license.modification, kind === "ENTERPRISE_LICENSE");
    assert.equal(license.termsHash.length, 64);
  }
  await submitPublication(store, alice, { manifest: await fixtureManifest({ id: "lic.private-empty" }) });
  await expectCode(defineLicense(store, alice, { actionId: "lic.private-empty", version: "1.0.0", kind: "PRIVATE", termsText: TEXT }), "validation_failed", "PRIVATE needs an allow list");
  await expectCode(defineLicense(store, alice, { actionId: "lic.private-empty", version: "1.0.0", kind: "FREE", termsText: "short" }), "validation_failed", "terms too short");
  await expectCode(defineLicense(store, alice, { actionId: "lic.private-empty", version: "1.0.0", kind: "NOPE" as never, termsText: TEXT }), "bad_request", "bad kind");
  await expectCode(
    defineLicense(store, alice, { actionId: "lic.private-empty", version: "1.0.0", kind: "FREE", termsText: TEXT, validFrom: "2026-12-02T00:00:00Z", validUntil: "2026-12-01T00:00:00Z" }),
    "validation_failed",
    "window inverted",
  );

  // ---- pricing guards ----
  const paid = "lic.kind-paid-per-execution";
  await expectCode(setPrice(store, bob, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000 }), "forbidden", "non-creator cannot price");
  await expectCode(setPrice(store, mallory, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000 }), "forbidden", "foreign creator cannot price");
  await expectCode(setPrice(store, alice, { actionId: "lic.kind-free", currency: "KRW", unit: "per_execution", amountMinor: 1000 }), "validation_failed", "no price for a free license");
  await assert.rejects(() => setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 10.5 }), /integer/);
  await assert.rejects(() => setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: -5 }), /negative/);
  await assert.rejects(() => setPrice(store, alice, { actionId: paid, currency: "BTC", unit: "per_execution", amountMinor: 5 }), /currency/);
  await expectCode(setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000, minMinor: 1200 }), "validation_failed", "min > amount");
  await expectCode(setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000, maxMinor: 900 }), "validation_failed", "amount > max");
  await expectCode(
    setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000, effectiveFrom: "2020-01-01T00:00:00Z" }),
    "validation_failed",
    "no retroactive price",
  );
  assert.equal((await listPricePlans(store, paid)).length, 0, "rejected prices left nothing behind");

  // ---- versioned prices; old contracts are preserved ----
  const v1 = await setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 1000, minMinor: 800, maxMinor: 1500 });
  assert.equal(v1.priceVersion, 1);
  const inTwoHours = new Date(Date.now() + 2 * 3600_000).toISOString();
  const v2 = await setPrice(store, alice, { actionId: paid, currency: "KRW", unit: "per_execution", amountMinor: 2000, effectiveFrom: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(v2.priceVersion, 2);
  assert.equal(v2.supersedesId, v1.id);
  assert.equal((await activePrice(store, paid))?.id, v1.id, "v2 is not in force yet");
  assert.equal((await activePrice(store, paid, inTwoHours))?.id, v2.id, "v2 takes effect later");
  const plans = await listPricePlans(store, paid);
  assert.equal(plans[0]!.amountMinor, 1000, "v1 row was not edited");
  await assert.rejects(() => store.update("pricePlans", v1.id, { amountMinor: 1 }), /append-only/);

  const q1 = await quoteFor(store, { actionId: paid, quantity: 3 });
  assert.equal(q1.free, false);
  assert.equal(q1.pricePlanId, v1.id);
  assert.equal(q1.amountMinor, 3000);
  assert.equal(q1.minMinor, 2400);
  assert.equal(q1.maxMinor, 4500);
  assert.equal(q1.display, "2,400 KRW ~ 4,500 KRW");
  assert.ok(Number.isInteger(q1.amountMinor));
  const q2 = await quoteFor(store, { actionId: paid, at: inTwoHours });
  assert.equal(q2.pricePlanId, v2.id);
  assert.equal(q2.amountMinor, 2000);
  const free = await quoteFor(store, { actionId: "lic.kind-free" });
  assert.deepEqual([free.free, free.amountMinor, free.display], [true, 0, "free"]);
  await expectCode(quoteFor(store, { actionId: paid, quantity: 0 }), "bad_request", "bad quantity");

  // ---- license checks gate execution ----
  const freeCheck = await checkLicense(store, { actionId: "lic.kind-free", version: "1.0.0", userId: bob.userId });
  assert.deepEqual([freeCheck.valid, freeCheck.consentRequired], [true, false], "free license needs no consent");
  const missing = await checkLicense(store, { actionId: "lic.nothing", version: "1.0.0", userId: bob.userId });
  assert.deepEqual([missing.valid, missing.reason], [false, "no_license"]);

  const paidLicense = (await getLicense(store, paid, "1.0.0"))!;
  const noConsent = await checkLicense(store, { actionId: paid, version: "1.0.0", userId: bob.userId });
  assert.deepEqual([noConsent.valid, noConsent.reason], [false, "consent_required"], "paid license blocks until the user consents");
  const consent = await acceptLicense(store, bob, paidLicense.id);
  assert.equal(consent.termsHash, paidLicense.termsHash);
  await acceptLicense(store, bob, paidLicense.id);
  assert.equal((await store.find("licenseConsents", { licenseId: paidLicense.id })).length, 1, "consent is recorded once");
  assert.equal((await checkLicense(store, { actionId: paid, version: "1.0.0", userId: bob.userId })).valid, true);
  assert.equal((await checkLicense(store, { actionId: paid, version: "1.0.0", userId: carol.userId })).valid, false, "consent is per user");

  const priv = "lic.kind-private";
  const privLicense = (await getLicense(store, priv, "1.0.0"))!;
  await acceptLicense(store, bob, privLicense.id);
  await acceptLicense(store, carol, privLicense.id);
  assert.equal((await checkLicense(store, { actionId: priv, version: "1.0.0", userId: bob.userId })).valid, true, "allow-listed user");
  const denied = await checkLicense(store, { actionId: priv, version: "1.0.0", userId: carol.userId });
  assert.deepEqual([denied.valid, denied.reason], [false, "private_not_allowed"], "consenting is not the same as being allowed");
  await acceptLicense(store, alice, privLicense.id);
  assert.equal((await checkLicense(store, { actionId: priv, version: "1.0.0", userId: alice.userId })).valid, true, "the owner can always run their own private Action");

  for (const kind of ["subscription", "enterprise-license", "custom"]) {
    const check = await checkLicense(store, { actionId: `lic.kind-${kind}`, version: "1.0.0", userId: bob.userId });
    assert.deepEqual([check.valid, check.reason], [false, "contract_billing_not_implemented"], `${kind} is listed but cannot run yet`);
  }

  await submitPublication(store, alice, { manifest: await fixtureManifest({ id: "lic.windowed" }) });
  await defineLicense(store, alice, {
    actionId: "lic.windowed",
    version: "1.0.0",
    kind: "FREE",
    termsText: TEXT,
    validFrom: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    validUntil: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const base = { actionId: "lic.windowed", version: "1.0.0", userId: bob.userId };
  assert.equal((await checkLicense(store, base)).valid, true);
  assert.equal((await checkLicense(store, { ...base, at: new Date(Date.now() + 3 * 86_400_000).toISOString() })).reason, "expired");
  assert.equal((await checkLicense(store, { ...base, at: new Date(Date.now() - 5 * 86_400_000).toISOString() })).reason, "not_yet_valid");

  console.log("network licensing ok - 6 license kinds, consent record, versioned prices, quotes, invalid license blocks");
}

void main();
