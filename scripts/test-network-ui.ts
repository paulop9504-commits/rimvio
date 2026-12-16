/**
 * Server-renders the Phase 14 UI from REAL API/route output (no hand-written fixtures):
 *  - Studio network tab views (publish / earnings / payouts + disputes)
 *  - Composition tab with the paid-cost notice, approval button and per-step usage chips
 *  - Hub listing pills
 * It checks what a user would actually read: honest provider labels, estimate-vs-confirmed, approval wording.
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EarningsView, NetworkTab, PayoutsView, PublishView } from "../components/action-platform/studio/intelligence/NetworkTab";
import { CompositionTab } from "../components/action-platform/studio/intelligence/CompositionTab";
import { ListingPills } from "../components/action-platform/network/hub-network";
import type { Listing } from "../components/action-platform/network/network-client";
import { approveCompositionRun, enqueueComposition, loadCompositionRun } from "../lib/action-platform/action-composition";
import { summarizeComposition } from "../lib/action-platform/action-composition/summary";
import { SimulatedPaymentProvider, setPaymentProvider } from "../lib/action-platform/action-network/billing";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { handleNetworkRequest } from "../lib/action-platform/action-network/api";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { networkStore } from "../lib/action-platform/action-network/store";
import { setSplitPolicy } from "../lib/action-platform/action-network/revenue";
import { loadStudioJob, studioJobWorkerTestHooks, tickStudioJobWorker } from "../lib/action-platform/coding-agent/async-job";
import { actorOf, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };
type Json = Record<string, any>;

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-ui-");
  studioJobWorkerTestHooks.suppressSchedule = true;
  const store = networkStore();
  const alice = actorOf("ui-alice");
  const operator = actorOf("ui-op", "operator");
  const reviewer = actorOf("ui-rev", "reviewer");
  const user = actorOf("ui-user");
  setPaymentProvider(new SimulatedPaymentProvider({ feeBps: 290 }));
  await setSplitPolicy(store, operator, { scope: "global", creatorBps: 7000 });
  await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
  await publishNetworkAction(store, alice, reviewer, { id: "ui.sheet.build", tags: ["xlsx", "spreadsheet"] });
  await publishNetworkAction(store, alice, reviewer, { id: "ui.sheet.verify", tags: ["verify", "spreadsheet"], priceMinor: 3000, minMinor: 2500, maxMinor: 3500 });
  await acceptLicense(store, user, (await getLicense(store, "ui.sheet.verify", "1.0.0"))!.id);

  // ---- composition: cost notice before anything runs ----
  const { run } = await enqueueComposition({ projectId: "ui", goal: "엑셀 표 만들고 검증해줘", userId: user.userId, allowActionIds: ["ui.sheet.build", "ui.sheet.verify"], kickWorker: false });
  await tickStudioJobWorker({ kinds: ["composition"] });
  const waiting = (await loadCompositionRun(run.id))!;
  assert.equal(waiting.status, "awaiting_approval");
  const summaryWaiting = summarizeComposition(waiting, await loadStudioJob(run.id));
  assert.ok(summaryWaiting.network?.awaiting.length === 1, "summary carries the awaiting cost line");
  const htmlWaiting = renderToStaticMarkup(createElement(CompositionTab, { runs: [summaryWaiting], loading: false, busy: null, onStart: () => {}, onControl: () => {} }));
  assert.match(htmlWaiting, /비용 · 라이선스 \(Hub\)/);
  assert.match(htmlWaiting, /비용 승인 필요/);
  assert.match(htmlWaiting, /비용 승인하고 실행/);
  assert.match(htmlWaiting, /승인 전에는 어떤 단계도 실행되지 않았습니다/);
  assert.match(htmlWaiting, /Hub · 무료/);
  assert.match(htmlWaiting, /PAID_PER_EXECUTION/);
  assert.doesNotMatch(htmlWaiting, /결제 완료|입금/, "never claims a real payment");

  // ---- after approval + real worker execution: usage chips are labelled simulated ----
  await approveCompositionRun({
    runId: run.id,
    approvedBy: user.userId,
    kickWorker: false,
    expectedPricePlans: Object.fromEntries(waiting.network!.awaiting.map((row) => [row.nodeId, row.pricePlanId])),
  });
  await tickStudioJobWorker({ kinds: ["composition"] });
  const done = (await loadCompositionRun(run.id))!;
  assert.equal(done.status, "completed", done.message);
  const htmlDone = renderToStaticMarkup(createElement(CompositionTab, { runs: [summarizeComposition(done, await loadStudioJob(run.id))], loading: false, busy: null, onStart: () => {}, onControl: () => {} }));
  assert.match(htmlDone, /비용 승인됨/);
  assert.match(htmlDone, /청구 없음/, "free and fixture-data steps show no charge");
  assert.match(htmlDone, /샘플\(fixture\) 데이터로 실행되어 청구하지 않았습니다/, "the default policy never bills fixture data and says so");

  // a run billed under the explicit test policy produces the simulated charge chip and real earnings rows
  const { approveRun } = await import("../lib/action-platform/action-network/attribution");
  const { executeNetworkAction } = await import("../lib/action-platform/action-network/network-execute");
  const { getExecutableAction } = await import("../lib/action-platform/registry");
  const { approval } = await approveRun(store, user, { actionId: "ui.sheet.verify", planId: "ui-billed", nodeId: "n1" });
  const billed = await executeNetworkAction({
    store,
    userId: user.userId,
    manifest: (await getExecutableAction("ui.sheet.verify"))!,
    input: {},
    planId: "ui-billed",
    nodeId: "n1",
    clientKey: "ui-b1",
    approvalId: approval.id,
    policy: { failure: "never_bill_failed", billFixtureData: true },
  });
  assert.equal(billed.outcome, "executed");
  const billedStep = { nodeId: "n1", actionId: "ui.sheet.verify", ok: true, mock: true, message: "ok", evidenceRefs: [], usage: billed.outcome === "executed" ? { usageId: billed.usage.id, billable: billed.usage.billable, amountMinor: billed.usage.amountMinor, currency: billed.usage.currency, chargeStatus: billed.charge?.status ?? null, providerMode: billed.charge?.providerMode ?? null, replayed: false } : undefined };
  const htmlBilled = renderToStaticMarkup(createElement(CompositionTab, { runs: [{ ...summarizeComposition(done, await loadStudioJob(run.id)), steps: [billedStep] as never }], loading: false, busy: null, onStart: () => {}, onControl: () => {} }));
  assert.match(htmlBilled, /시뮬레이션 청구 3,000 KRW/);

  // ---- studio network views from the real API payloads ----
  const call = async (path: string[], actor = alice, method = "GET", body: Json = {}) =>
    (await handleNetworkRequest({ method, path, query: new URLSearchParams(), body, actor, store })).body as Json;
  const me = await call(["me"]);
  const net = {
    me,
    publications: (await call(["publications"])).publications,
    dashboard: await call(["dashboard"]),
    payouts: await call(["payouts"]),
    disputes: (await call(["disputes"])).disputes,
    loading: false,
    busy: null,
    error: null,
    refresh: async () => {},
    register: async () => {},
    submit: async () => {},
    step: async () => {},
    review: async () => {},
    requestPayout: async () => {},
    fileDispute: async () => {},
  } as any;
  const tab = renderToStaticMarkup(createElement(NetworkTab, { net }));
  assert.match(tab, /시뮬레이션 결제/, "provider banner is honest");
  assert.match(tab, /실제 입금\/출금이 아닙니다/);
  const publish = renderToStaticMarkup(createElement(PublishView, { net }));
  assert.match(publish, /Hub에 제출/);
  assert.match(publish, /게시됨/);
  const earnings = renderToStaticMarkup(createElement(EarningsView, { net }));
  assert.match(earnings, /추정 · 시뮬레이션/, "simulated money is labelled as an estimate");
  assert.doesNotMatch(earnings, />확정</, "nothing is shown as confirmed");
  const payouts = renderToStaticMarkup(createElement(PayoutsView, { net }));
  assert.match(payouts, /지급 요청/);
  assert.match(payouts, /Nothing real|simulated|시뮬레이션/i);

  const unregistered = renderToStaticMarkup(createElement(NetworkTab, { net: { ...net, me: { ...me, creator: null } } }));
  assert.match(unregistered, /제작자로 등록/);
  assert.match(unregistered, /약관/);

  // ---- hub pills from a real listing ----
  const listings = (await call(["listings"], user)).listings as Listing[];
  const paid = listings.find((row) => row.actionId === "ui.sheet.verify")!;
  const pills = renderToStaticMarkup(createElement(ListingPills, { listing: paid }));
  assert.match(pills, /검증됨/);
  assert.match(pills, /PAID_PER_EXECUTION/);
  assert.match(pills, /2,500 KRW ~ 3,500 KRW/);

  console.log("network ui ok - composition cost notice/approval/usage, studio network views, hub pills render real route output");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
