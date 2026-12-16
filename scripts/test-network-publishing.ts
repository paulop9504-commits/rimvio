import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { listAudit } from "../lib/action-platform/action-network/audit";
import {
  CREATOR_TERMS_HASH,
  CREATOR_TERMS_VERSION,
  getCreatorForUser,
  publicCreatorProfile,
  registerCreator,
  updateCreatorProfile,
} from "../lib/action-platform/action-network/creator";
import { isNetworkError } from "../lib/action-platform/action-network/errors";
import { defineLicense } from "../lib/action-platform/action-network/licensing";
import {
  changePublicationStanding,
  findPublication,
  getPublication,
  hashManifest,
  publishPublication,
  reviewPublication,
  submitPublication,
  validatePublication,
  verifyPublication,
} from "../lib/action-platform/action-network/publishing";
import { networkStore } from "../lib/action-platform/action-network/store";
import { loadGovernanceRecord } from "../lib/action-platform/action-trust/store";
import { getExecutableAction } from "../lib/action-platform/registry";
import { readExecution } from "../lib/action-platform/runtime";
import { platformRoot } from "../lib/action-platform/store";
import { actorOf, fixtureManifest, tempPlatformRoot } from "./network-test-support";

async function expectCode(promise: Promise<unknown>, code: string, label: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    assert.ok(isNetworkError(error), `${label}: expected NetworkError, got ${String(error)}`);
    assert.equal(error.code, code, `${label}: ${error.message}`);
    return;
  }
  assert.fail(`${label}: expected ${code} but it succeeded`);
}

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
const FREE_TERMS = "Free to use. No warranty. Creator keeps copyright.";

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-publish-");
  const store = networkStore();
  const alice = actorOf("user-alice");
  const mallory = actorOf("user-mallory");
  const bob = actorOf("user-bob");
  const reviewer = actorOf("user-reviewer", "reviewer");

  // ---- 1. creator registration + consent ----
  await expectCode(
    registerCreator(store, alice, { kind: "DEVELOPER", displayName: "Alice", acceptedTermsVersion: "old-terms" }),
    "validation_failed",
    "wrong terms version",
  );
  await expectCode(registerCreator(store, alice, { kind: "HACKER" as never, displayName: "Alice", ...terms }), "bad_request", "bad kind");
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "x.none" }) }), "forbidden", "not a creator yet");

  const aliceCreator = await registerCreator(store, alice, {
    kind: "DEVELOPER",
    displayName: "Alice <script>alert(1)</script>",
    bio: "I build things\u0007",
    links: ["https://example.com/alice", "javascript:alert(1)", "not a url"],
    ...terms,
    taxCountry: "kr",
  });
  assert.equal(aliceCreator.tosHash, CREATOR_TERMS_HASH, "consent stores the exact terms hash");
  assert.equal(aliceCreator.tosVersion, CREATOR_TERMS_VERSION);
  assert.ok(!aliceCreator.displayName.includes("<"), "markup stripped from untrusted profile text");
  assert.deepEqual(aliceCreator.links, ["https://example.com/alice"], "only http(s) links survive");
  assert.equal(aliceCreator.taxCountry, "KR");
  const again = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Other", ...terms });
  assert.equal(again.id, aliceCreator.id, "one creator profile per user");
  const malloryCreator = await registerCreator(store, mallory, { kind: "ORGANIZATION", displayName: "Mallory Corp", ...terms });
  assert.notEqual(malloryCreator.id, aliceCreator.id);
  const publicProfile = publicCreatorProfile(aliceCreator) as Record<string, unknown>;
  assert.ok(!("userId" in publicProfile) && !("taxCountry" in publicProfile), "public profile has no user id / tax data");
  await updateCreatorProfile(store, alice, { bio: "updated bio" });
  assert.equal((await getCreatorForUser(store, "user-alice"))?.bio, "updated bio");

  // ---- 2. submit: ownership is stamped by the server ----
  const manifest = await fixtureManifest({ id: "net.report", name: "Report builder" });
  (manifest.metadata as Record<string, unknown>).creatorId = malloryCreator.id; // a forged claim
  const draft = await submitPublication(store, alice, { manifest });
  assert.equal(draft.state, "DRAFT");
  assert.equal((draft.manifest.metadata as { creatorId: string }).creatorId, aliceCreator.id, "forged creatorId overwritten");
  assert.equal(draft.manifestHash, hashManifest(draft.manifest));
  await expectCode(submitPublication(store, mallory, { manifest: await fixtureManifest({ id: "net.report", version: "1.0.1" }) }), "conflict", "action id owned by another creator");
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "research.sector-brief" }) }), "conflict", "builtin id");
  await expectCode(submitPublication(store, alice, { manifest: { id: "broken" } }), "validation_failed", "invalid manifest");
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "net.bad", version: "v1" }) }), "validation_failed", "bad semver");

  // ---- 3. validation needs a license; failing checklist returns to DRAFT ----
  await expectCode(validatePublication(store, mallory, draft.id), "forbidden", "validate foreign publication");
  const noLicense = await validatePublication(store, alice, draft.id);
  assert.equal(noLicense.state, "DRAFT", "blocking checklist failure keeps it out of review");
  assert.equal(noLicense.checklist.find((item) => item.id === "license_defined")?.passed, false);

  await expectCode(
    defineLicense(store, mallory, { actionId: "net.report", version: "1.0.0", kind: "FREE", termsText: FREE_TERMS }),
    "forbidden",
    "license on foreign Action",
  );
  const license = await defineLicense(store, alice, { actionId: "net.report", version: "1.0.0", kind: "FREE", termsText: FREE_TERMS });
  assert.equal(license.kind, "FREE");
  await expectCode(defineLicense(store, alice, { actionId: "net.report", version: "1.0.0", kind: "FREE", termsText: FREE_TERMS }), "immutable", "license redefinition");

  const underReview = await validatePublication(store, alice, draft.id);
  assert.equal(underReview.state, "UNDER_REVIEW");
  assert.ok(underReview.checklist.every((item) => !item.blocking || item.passed), "all blocking items passed");
  // the manifest is frozen once it left DRAFT
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "net.report", name: "sneaky edit" }) }), "immutable", "edit after validation");

  // ---- 4. failing verification can never reach VERIFIED / PUBLISHED ----
  const badManifest = await fixtureManifest({ id: "net.broken", failVerification: true });
  const badDraft = await submitPublication(store, alice, { manifest: badManifest });
  await defineLicense(store, alice, { actionId: "net.broken", version: "1.0.0", kind: "FREE", termsText: FREE_TERMS });
  assert.equal((await validatePublication(store, alice, badDraft.id)).state, "UNDER_REVIEW");
  await expectCode(reviewPublication(store, reviewer, badDraft.id, { decision: "approve", note: "skip verify" }), "invalid_transition", "approve before VERIFIED");
  const rejected = await verifyPublication(store, alice, badDraft.id);
  assert.equal(rejected.state, "REJECTED");
  assert.equal(rejected.verification?.verified, false);
  assert.ok(rejected.verification?.executionId, "the failing verification was a real execution record");
  await expectCode(reviewPublication(store, reviewer, badDraft.id, { decision: "approve", note: "x" }), "invalid_transition", "approve rejected");
  await expectCode(publishPublication(store, alice, badDraft.id), "invalid_transition", "publish rejected");
  assert.equal(await getExecutableAction("net.broken"), null, "a rejected Action never reaches the Hub registry");

  // ---- 5. verified -> approved -> published ----
  await expectCode(verifyPublication(store, mallory, draft.id), "forbidden", "foreign verify");
  const verified = await verifyPublication(store, alice, draft.id);
  assert.equal(verified.state, "VERIFIED", JSON.stringify(verified.verification));
  assert.equal(verified.verification?.verified, true);
  const execution = await readExecution(String(verified.verification?.executionId));
  assert.ok(execution && execution.verified && execution.status === "succeeded", "evidence points at a real, verified execution");

  await expectCode(reviewPublication(store, alice, draft.id, { decision: "approve", note: "self" }), "forbidden", "creator cannot review");
  await expectCode(reviewPublication(store, bob, draft.id, { decision: "approve", note: "x" }), "forbidden", "non-reviewer");
  await expectCode(publishPublication(store, alice, draft.id), "invalid_transition", "publish before approval");
  const approved = await reviewPublication(store, reviewer, draft.id, { decision: "approve", note: "looks good api_key=SECRET123" });
  assert.equal(approved.state, "APPROVED");
  assert.equal(approved.governanceState, "APPROVED", "Phase 12 governance record approved");
  assert.equal((await loadGovernanceRecord("net.report", "1.0.0"))?.state, "APPROVED");
  await expectCode(publishPublication(store, mallory, draft.id), "forbidden", "foreign publish");

  assert.equal(await getExecutableAction("net.report"), null, "not in Hub before publish");
  const published = await publishPublication(store, alice, draft.id);
  assert.equal(published.state, "PUBLISHED");
  assert.ok(published.publishedAt);
  const live = await getExecutableAction("net.report");
  assert.equal(live?.version, "1.0.0");
  assert.equal(live?.metadata.creatorId, aliceCreator.id);

  // ---- 6. published versions are immutable; changes are new versions ----
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "net.report", name: "tampered" }) }), "immutable", "overwrite published");
  await expectCode(submitPublication(store, alice, { manifest: await fixtureManifest({ id: "net.report", version: "0.9.0" }) }), "conflict", "older version");
  const v1File = await readFile(path.join(platformRoot(), "registry", "net.report", "1.0.0.json"), "utf8");
  const next = await submitPublication(store, alice, { manifest: await fixtureManifest({ id: "net.report", version: "1.1.0", name: "Report builder 2" }) });
  assert.equal(next.version, "1.1.0");
  assert.equal(next.state, "DRAFT");
  assert.equal(hashManifest(JSON.parse(v1File)), published.manifestHash, "the published 1.0.0 file still matches its hash");
  assert.equal((await findPublication(store, "net.report", "1.0.0"))?.state, "PUBLISHED", "old version untouched by the new draft");

  // ---- 7. standing changes ----
  await expectCode(changePublicationStanding(store, mallory, draft.id, "DEPRECATED", "not mine"), "forbidden", "foreign deprecate");
  await expectCode(changePublicationStanding(store, alice, draft.id, "SUSPENDED", "self suspend"), "forbidden", "creator cannot suspend");
  await expectCode(changePublicationStanding(store, reviewer, draft.id, "SUSPENDED", " "), "validation_failed", "reason required");
  const restricted = await changePublicationStanding(store, reviewer, draft.id, "RESTRICTED", "incident under review");
  assert.equal(restricted.state, "RESTRICTED");
  assert.equal(restricted.governanceState, "RESTRICTED");
  const suspended = await changePublicationStanding(store, reviewer, draft.id, "SUSPENDED", "confirmed security issue");
  assert.equal(suspended.state, "SUSPENDED");
  assert.equal(await getExecutableAction("net.report"), null, "suspended Action leaves the executable Hub set");
  const back = await changePublicationStanding(store, reviewer, draft.id, "PUBLISHED", "issue resolved");
  assert.equal(back.state, "PUBLISHED");
  assert.equal(back.governanceState, "APPROVED");
  assert.ok(await getExecutableAction("net.report"), "reinstated");
  const deprecated = await changePublicationStanding(store, alice, draft.id, "DEPRECATED", "superseded");
  assert.equal(deprecated.state, "DEPRECATED");
  await expectCode(changePublicationStanding(store, reviewer, draft.id, "PUBLISHED", "again"), "invalid_transition", "deprecated is terminal");

  // ---- 8. audit trail: every transition is recorded, secrets are masked ----
  const trail = await listAudit(store, "publication", draft.id);
  const transitions = trail.filter((row) => row.event === "publication.transition").map((row) => (row.detail as { to: string }).to);
  assert.deepEqual(transitions, [
    "VALIDATING",
    "DRAFT",
    "VALIDATING",
    "UNDER_REVIEW",
    "VERIFIED",
    "APPROVED",
    "PUBLISHED",
    "RESTRICTED",
    "SUSPENDED",
    "PUBLISHED",
    "DEPRECATED",
  ]);
  assert.ok(!JSON.stringify(trail).includes("SECRET123"), "secrets are masked in the audit log");
  assert.equal((await getPublication(store, draft.id))?.state, "DEPRECATED");

  console.log("network publishing ok - creator identity, checklist, real verification, governance review, immutability, audit (file store)");
}

void main();
