/**
 * 14-F: Agent <-> Hub link inside the real Phase 13 composition path (enqueue -> claimed worker -> runtime).
 * Fixture data is labeled as such; the billing policy is switched to "bill fixture data" ONLY in the scenarios that
 * need a real capture, because every Action in this repo runs on fixture data.
 */
import assert from "node:assert/strict";
import { listUsage, planContributions } from "../lib/action-platform/action-network/attribution";
import { SimulatedPaymentProvider, NotConnectedProvider, setPaymentProvider } from "../lib/action-platform/action-network/billing";
import { createCompositionGate, estimateRunCost } from "../lib/action-platform/action-network/composition-gate";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { setPrice } from "../lib/action-platform/action-network/pricing";
import { changePublicationStanding, getPublication } from "../lib/action-platform/action-network/publishing";
import { networkStore } from "../lib/action-platform/action-network/store";
import {
  approveCompositionRun,
  buildCompositionCatalog,
  enqueueComposition,
  executeCompositionRun,
  loadCompositionRun,
  planComposition,
} from "../lib/action-platform/action-composition";
import { studioJobWorkerTestHooks, tickStudioJobWorker } from "../lib/action-platform/coding-agent/async-job";
import { executeAction } from "../lib/action-platform/runtime";
import type { ActionManifest } from "../lib/action-platform/types";
import { actorOf, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_HASH ? CREATOR_TERMS_VERSION : "", acceptedTermsHash: CREATOR_TERMS_HASH };
const GOAL = "엑셀 표 만들고 검증해줘";
const BILL_FIXTURE = { failure: "never_bill_failed", billFixtureData: true } as const;

async function consent(userId: string, actionId: string): Promise<void> {
  const store = networkStore();
  const license = await getLicense(store, actionId, "1.0.0");
  await acceptLicense(store, actorOf(userId), license!.id);
}

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-cmp-");
  studioJobWorkerTestHooks.suppressSchedule = true;
  const store = networkStore();
  const reviewer = actorOf("cmp-reviewer", "reviewer");
  const alice = actorOf("cmp-alice");
  const bella = actorOf("cmp-bella");
  const carol = actorOf("cmp-carol");
  const aliceC = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  const bellaC = await registerCreator(store, bella, { kind: "DEVELOPER", displayName: "Bella", ...terms });
  await registerCreator(store, carol, { kind: "INDIVIDUAL", displayName: "Carol", ...terms });

  await publishNetworkAction(store, alice, reviewer, { id: "net.sheet.build", tags: ["xlsx", "spreadsheet"] });
  await publishNetworkAction(store, bella, reviewer, { id: "net.sheet.verify", tags: ["verify", "spreadsheet"], priceMinor: 3000 });
  const risky = await publishNetworkAction(store, carol, reviewer, { id: "net.sheet.risky", tags: ["xlsx", "spreadsheet"] });
  const user = "cmp-user";
  await consent(user, "net.sheet.verify");

  // ---- no payment provider: the paid Action is excluded from discovery with an honest reason ----
  setPaymentProvider(new NotConnectedProvider("test"));
  const noProv = await buildCompositionCatalog({ network: { userId: user } });
  const verifyNoProv = noProv.entries.find((e) => e.actionId === "net.sheet.verify")!;
  assert.equal(verifyNoProv.network?.allowed, false);
  assert.equal(verifyNoProv.network?.code, "provider_not_connected");
  const planned = planComposition({ projectId: "p", goal: GOAL, catalog: noProv.entries });
  assert.ok(planned.ranked.some((r) => r.actionId === "net.sheet.verify" && r.excluded && /provider_not_connected/.test(r.excludeReason ?? "")));
  assert.ok(!planned.plan?.nodes.some((n) => n.actionId === "net.sheet.verify"), "an unrunnable paid Action is never planned");

  // ---- discovery facts: license, price, budget, trust ----
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));
  const cat = await buildCompositionCatalog({ network: { userId: user } });
  const verifyEntry = cat.entries.find((e) => e.actionId === "net.sheet.verify")!;
  assert.equal(verifyEntry.network?.allowed, true);
  assert.equal(verifyEntry.network?.free, false);
  assert.equal(verifyEntry.network?.maxMinor, 3000);
  assert.equal(verifyEntry.network?.licenseKind, "PAID_PER_EXECUTION");
  assert.equal(verifyEntry.network?.creatorId, bellaC.id);
  assert.equal(cat.entries.find((e) => e.actionId === "net.sheet.build")?.network?.free, true);
  const budgeted = await buildCompositionCatalog({ network: { userId: user, budgetMinor: 1000 } });
  assert.equal(budgeted.entries.find((e) => e.actionId === "net.sheet.verify")?.network?.code, "over_budget");
  const stranger = await buildCompositionCatalog({ network: { userId: "cmp-stranger" } });
  assert.equal(stranger.entries.find((e) => e.actionId === "net.sheet.verify")?.network?.code, "license_invalid", "no consent -> not usable");

  // ---- cost estimate before anything runs ----
  const plan = planComposition({ projectId: "p", goal: GOAL, catalog: cat.entries }).plan!;
  assert.equal(plan.nodes.length >= 3, true, "build + verify + risky discovered");
  const costs = await estimateRunCost(store, { userId: user, nodes: plan.nodes, manifests: [...cat.manifests.values()] });
  assert.equal(costs.filter((c) => !c.free).length, 1);
  assert.equal(costs.find((c) => !c.free)?.maxMinor, 3000);

  // ---- security: a suspended version is excluded and can never run ----
  await changePublicationStanding(store, reviewer, risky.id, "SUSPENDED", "incident under investigation");
  const afterSuspend = await buildCompositionCatalog({ network: { userId: user } });
  assert.ok(!afterSuspend.entries.some((e) => e.actionId === "net.sheet.risky" && e.network?.allowed), "suspended Action is not discoverable as usable");
  const riskyManifest = (await getPublication(store, risky.id))!.manifest as unknown as ActionManifest;
  const before = (await listUsage(store, {})).length;
  const direct = await executeNetworkAction({ store, userId: user, manifest: riskyManifest, input: {} });
  assert.equal(direct.outcome, "blocked");
  if (direct.outcome === "blocked") assert.equal(direct.code, "security_blocked");
  assert.equal((await listUsage(store, {})).length, before, "blocked run leaves no usage and ran nothing");
  const blockedAudit = (await store.find("auditLog", { event: "execution.blocked", entityId: "net.sheet.risky" })).length;
  assert.ok(blockedAudit >= 1, "the attempt is audited");

  // ---- real queue path: paid step needs the user's approval and nothing runs before it ----
  const { run: queued } = await enqueueComposition({
    projectId: "p1",
    goal: GOAL,
    userId: user,
    allowActionIds: ["net.sheet.build", "net.sheet.verify"],
    kickWorker: false,
  });
  const tick1 = await tickStudioJobWorker({ kinds: ["composition"] });
  assert.equal(tick1.status, "awaiting_approval");
  const waiting = (await loadCompositionRun(queued.id))!;
  assert.equal(waiting.status, "awaiting_approval");
  assert.equal(waiting.stepResults.length, 0, "nothing ran before cost approval");
  assert.equal(waiting.network?.awaiting.length, 1);
  assert.match(waiting.network!.awaiting[0]!.display, /3,000|3000/);
  assert.ok(waiting.network!.costs.some((c) => c.free) && waiting.network!.costs.some((c) => !c.free));
  assert.equal((await listUsage(store, { planId: queued.id })).length, 0);

  // price moves after the user saw 3,000 -> approving the shown price is refused, nothing is approved
  const shown = { [waiting.network!.awaiting[0]!.nodeId]: waiting.network!.awaiting[0]!.pricePlanId };
  const v2 = await setPrice(store, bella, { actionId: "net.sheet.verify", currency: "KRW", unit: "per_execution", amountMinor: 3500 });
  await assert.rejects(() => approveCompositionRun({ runId: queued.id, approvedBy: user, kickWorker: false, expectedPricePlans: shown }), /price changed for/);
  assert.equal((await store.find("runApprovals", { userId: user })).length, 0, "no approval was created for a moved price");
  await assert.rejects(() => approveCompositionRun({ runId: queued.id, approvedBy: "cmp-someone-else", kickWorker: false }), /only the user who owns/);
  assert.equal((await tickStudioJobWorker({ kinds: ["composition"] })).ran, false, "still waiting, still not claimable");

  // the refusal refreshed what the user sees; approving THAT (pinned to the new plan) works
  const refreshed = (await loadCompositionRun(queued.id))!;
  assert.equal(refreshed.network?.awaiting[0]?.pricePlanId, v2.id, "the run now shows the current price plan");
  assert.match(refreshed.network!.awaiting[0]!.display, /3,500|3500/);
  await approveCompositionRun({
    runId: queued.id,
    approvedBy: user,
    kickWorker: false,
    expectedPricePlans: { [refreshed.network!.awaiting[0]!.nodeId]: refreshed.network!.awaiting[0]!.pricePlanId },
  });  const tick2 = await tickStudioJobWorker({ kinds: ["composition"] });
  assert.equal(tick2.status, "completed");
  const done = (await loadCompositionRun(queued.id))!;
  assert.equal(done.status, "completed", done.message);
  assert.equal(done.stepResults.length, 2);
  assert.ok(done.stepResults.every((s) => s.ok && s.mock && s.executionId && s.usage), "each step has a real execution and a usage attribution");
  const paidStep = done.stepResults.find((s) => s.actionId === "net.sheet.verify")!;
  assert.equal(paidStep.usage?.billable, false, "default policy: fixture data is never billed");
  assert.equal(paidStep.usage?.chargeStatus, "VOIDED");
  assert.equal(paidStep.usage?.providerMode, "simulated");
  const usageRows = await listUsage(store, { planId: queued.id });
  assert.equal(usageRows.length, 2);
  assert.equal(usageRows.find((u) => u.actionId === "net.sheet.verify")?.pricePlanId, v2.id, "executed under the price that was approved");

  // ---- completed actions are never re-run, never re-billed ----
  let calls = 0;
  const gate = createCompositionGate({ store, userId: user, policy: BILL_FIXTURE });
  await executeCompositionRun(done, {
    gate,
    getManifest: async (id) => cat.manifests.get(id) ?? null,
    execute: async (...args) => {
      calls += 1;
      return executeAction(...args);
    },
  });
  assert.equal(calls, 0);
  assert.equal((await listUsage(store, { planId: queued.id })).length, 2, "no extra usage rows");

  // ---- two paid Actions, two creators, real capture: per-Action contributions in one plan ----
  await publishNetworkAction(store, alice, reviewer, { id: "net.sheet.premium", tags: ["xlsx", "spreadsheet", "verify"], priceMinor: 2000 });
  await consent(user, "net.sheet.premium");
  const full = await buildCompositionCatalog({ network: { userId: user }, allowActionIds: ["net.sheet.verify", "net.sheet.premium"] });
  const dagRun = planComposition({ projectId: "p2", goal: GOAL, catalog: full.entries });
  dagRun.userId = user;
  assert.equal(dagRun.plan?.nodes.length, 2);
  const dagGate = createCompositionGate({ store, userId: user, policy: BILL_FIXTURE });
  await executeCompositionRun(dagRun, { gate: dagGate, getManifest: async (id) => full.manifests.get(id) ?? null, execute: executeAction });
  assert.equal(dagRun.status, "awaiting_approval");
  assert.equal(dagRun.stepResults.length, 0);
  const { approveCompositionCosts } = await import("../lib/action-platform/action-network/composition-gate");
  await approveCompositionCosts(store, { userId: user, run: dagRun });
  await executeCompositionRun(dagRun, { gate: dagGate, getManifest: async (id) => full.manifests.get(id) ?? null, execute: executeAction });
  assert.equal(dagRun.status, "completed", dagRun.message);
  const contributions = await planContributions(store, dagRun.id);
  assert.equal(contributions.contributions.length, 2);
  assert.deepEqual(new Set(contributions.creators), new Set([aliceC.id, bellaC.id]), "each creator gets their own Action's attribution");
  assert.equal(contributions.contributions.every((c) => c.billable), true);
  assert.equal(contributions.totalsByCurrency.KRW, 3500 + 2000);
  assert.ok(dagRun.stepResults.every((s) => s.usage?.chargeStatus === "CAPTURED" && s.usage.providerMode === "simulated"));

  // ---- a step whose approval no longer matches stops the run instead of charging ----
  const staleRun = planComposition({ projectId: "p3", goal: GOAL, catalog: full.entries });
  staleRun.userId = user;
  await executeCompositionRun(staleRun, { gate: dagGate, getManifest: async (id) => full.manifests.get(id) ?? null, execute: executeAction });
  await approveCompositionCosts(store, { userId: user, run: staleRun });
  await setPrice(store, alice, { actionId: "net.sheet.premium", currency: "KRW", unit: "per_execution", amountMinor: 2600 });
  await executeCompositionRun(staleRun, { gate: dagGate, getManifest: async (id) => full.manifests.get(id) ?? null, execute: executeAction });
  assert.equal(staleRun.status, "awaiting_approval", staleRun.message);
  assert.match(staleRun.message, /need your approval/);
  assert.equal(staleRun.network?.awaiting.length, 1, "only the repriced step asks again");
  assert.equal(staleRun.network?.awaiting[0]?.actionId, "net.sheet.premium");
  assert.equal((await listUsage(store, { planId: staleRun.id })).length, 0, "nothing ran or was billed under the stale approval");

  console.log("network composition ok - discovery facts, approval before run, price pin, security block, per-Action attribution");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
