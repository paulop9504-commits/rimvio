/**
 * Phase 10–13 HTTP + UI surface. Calls the REAL route handlers (enqueue/poll/decide), drives the REAL
 * Phase B worker, and server-renders the REAL components from the route output. No stubbed data.
 * Fixture-backed Actions run through the real runtime and are labeled Mock — never Live.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as knowledgeRoute from "../app/api/platform/studio/projects/[projectId]/knowledge/route";
import * as knowledgeItemRoute from "../app/api/platform/studio/projects/[projectId]/knowledge/[knowledgeId]/route";
import * as compositionRoute from "../app/api/platform/studio/projects/[projectId]/composition/route";
import * as compositionItemRoute from "../app/api/platform/studio/projects/[projectId]/composition/[runId]/route";
import * as governanceRoute from "../app/api/platform/studio/governance/route";
import * as taskPollRoute from "../app/api/platform/studio/projects/[projectId]/agent/tasks/[taskId]/route";
import * as taskControlRoute from "../app/api/platform/studio/projects/[projectId]/agent/tasks/[taskId]/control/route";
import { CompositionTab } from "../components/action-platform/studio/intelligence/CompositionTab";
import { KnowledgeTab } from "../components/action-platform/studio/intelligence/KnowledgeTab";
import { TrustTab } from "../components/action-platform/studio/intelligence/TrustTab";
import { SelfCorrectionCard } from "../components/action-platform/studio/assistant/SelfCorrectionCard";
import type { TaskSummary } from "../components/action-platform/studio/types/studio-ui";
import { runAgentHarness, type HarnessModelAdapter } from "../lib/action-platform/coding-agent/harness";
import {
  enqueueCodingAgentTask,
  loadStudioJob,
  saveStudioJob,
  studioJobWorkerTestHooks,
  tickStudioJobWorker,
} from "../lib/action-platform/coding-agent/async-job";
import { loadTask, saveTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, writeProjectFile } from "../lib/action-platform/studio";
import { makeAction } from "./_studio-fixture-action";

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

async function call(
  handler: unknown,
  method: string,
  url: string,
  body?: unknown,
  params: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, any> }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const response = await (handler as Handler)(new Request(`http://localhost${url}`, init), {
    params: Promise.resolve(params),
  });
  return { status: response.status, json: (await response.json()) as Record<string, any> };
}

const noop = () => undefined;

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-intel-ui-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  studioJobWorkerTestHooks.suppressSchedule = true;
  try {
    const project = await createProject("intel-ui");
    const projectId = project.id;
    const P = { projectId };

    // ── Phase 13: composition over HTTP ────────────────────────────────────────────────────────
    const build = await makeAction({ id: "demo.sheet.build", name: "Sheet build", tags: ["xlsx", "spreadsheet"] });
    const verify = await makeAction({ id: "demo.sheet.verify", name: "Sheet verify", tags: ["verify", "spreadsheet"] });
    const gate = await makeAction({ id: "demo.sheet.gated", name: "Sheet gated", tags: ["xlsx", "spreadsheet"], confirm: true });
    const GOAL = "엑셀 표 만들고 검증해줘";

    assert.equal((await call(compositionRoute.POST, "POST", "/c", { goal: "  " }, P)).status, 400);
    assert.equal((await call(compositionRoute.POST, "POST", "/c", "{not json", P)).status, 400);
    assert.equal((await call(compositionRoute.GET, "GET", "/c", undefined, { projectId: "nope" })).status, 404);

    const created = await call(compositionRoute.POST, "POST", "/c", { goal: GOAL, allowActionIds: [build.id, verify.id] }, P);
    assert.equal(created.status, 200);
    assert.equal(created.json.enqueued, true);
    assert.equal(created.json.run.status, "queued", "HTTP returns at enqueue — nothing executed inline");
    assert.equal(created.json.run.steps.length, 0);
    const runId = created.json.run.id as string;

    const tick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(tick.status, "completed");

    const polled = await call(compositionItemRoute.GET, "GET", `/c/${runId}`, undefined, { ...P, runId });
    assert.equal(polled.status, 200);
    const run = polled.json.run;
    assert.equal(run.status, "completed", run.message);
    assert.equal(run.steps.length, 2);
    assert.equal(run.mockSteps, 2);
    assert.equal(run.liveSteps, 0, "fixture data is never counted as live");
    assert.ok(run.steps.every((step: Record<string, unknown>) => !("output" in step)), "step outputs are not exposed over HTTP");
    assert.equal(run.finalVerification.ok, true);
    assert.equal((await call(compositionItemRoute.GET, "GET", `/c/${runId}`, undefined, { projectId: "other", runId })).status, 404);

    // Approval gate over HTTP: nothing runs before the human decision.
    const gatedCreated = await call(compositionRoute.POST, "POST", "/c", { goal: GOAL, allowActionIds: [gate.id, verify.id] }, P);
    const gatedId = gatedCreated.json.run.id as string;
    await tickStudioJobWorker({ kinds: ["composition"] });
    const gatedPoll = await call(compositionItemRoute.GET, "GET", `/c/${gatedId}`, undefined, { ...P, runId: gatedId });
    assert.equal(gatedPoll.json.run.status, "awaiting_approval");
    assert.equal(gatedPoll.json.run.queueStatus, "awaiting_approval");
    assert.equal(gatedPoll.json.run.steps.length, 0, "no step executed before approval");
    assert.equal(gatedPoll.json.run.approval.approvedAt, null);
    assert.equal((await call(compositionItemRoute.POST, "POST", `/c/${gatedId}`, { action: "nope" }, { ...P, runId: gatedId })).status, 400);
    assert.equal((await call(compositionItemRoute.POST, "POST", `/c/${gatedId}`, { action: "clarify", answers: " " }, { ...P, runId: gatedId })).status, 400);

    const gatedMarkup = renderToStaticMarkup(
      createElement(CompositionTab, {
        runs: [gatedPoll.json.run],
        loading: false,
        busy: null,
        onStart: noop,
        onControl: noop,
      }),
    );
    assert.match(gatedMarkup, /승인하고 실행/);
    assert.match(gatedMarkup, /승인 전에는 어떤 단계도 실행되지 않았습니다/);

    const approved = await call(compositionItemRoute.POST, "POST", `/c/${gatedId}`, { action: "approve" }, { ...P, runId: gatedId });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.run.approval.approvedBy, "studio-user");
    assert.equal(approved.json.run.queueStatus, "queued");
    await tickStudioJobWorker({ kinds: ["composition"] });
    const afterApproval = (await call(compositionItemRoute.GET, "GET", `/c/${gatedId}`, undefined, { ...P, runId: gatedId })).json.run;
    assert.equal(afterApproval.status, "completed", afterApproval.message);
    assert.equal(afterApproval.mockSteps, 2);

    const listed = await call(compositionRoute.GET, "GET", "/c", undefined, P);
    assert.equal(listed.json.runs.length, 2);
    const compMarkup = renderToStaticMarkup(
      createElement(CompositionTab, { runs: listed.json.runs, loading: false, busy: null, onStart: noop, onControl: noop }),
    );
    assert.match(compMarkup, /Mock · fixture/);
    assert.match(compMarkup, /Live 0/);
    assert.match(compMarkup, /Mock 2/);
    assert.match(compMarkup, /fixture\(모의\) 데이터입니다/);
    assert.doesNotMatch(compMarkup, />Live</, "no step is rendered as a Live success");
    assert.match(compMarkup, /계획 검증 통과/);
    const emptyMarkup = renderToStaticMarkup(
      createElement(CompositionTab, { runs: [], loading: false, busy: null, onStart: noop, onControl: noop }),
    );
    assert.match(emptyMarkup, /아직 조합 실행이 없습니다/);
    const loadingMarkup = renderToStaticMarkup(
      createElement(CompositionTab, { runs: [], loading: true, busy: null, onStart: noop, onControl: noop }),
    );
    assert.match(loadingMarkup, /aria-busy="true"/);

    // ── Phase 11: knowledge over HTTP ──────────────────────────────────────────────────────────
    assert.equal((await call(knowledgeRoute.POST, "POST", "/k", { title: "x", inputs: [] }, P)).status, 400);
    const body = [
      "Intent: Write a short note file in the project",
      "Domain: workspace.file",
      "Input: note",
      "Output: path",
      "Step 1: validate note text",
      "Step 2: write NOTES.md",
      "Verification: file_exists",
      "Permission: project.write",
      "api_key=should-not-persist",
    ].join("\n");
    const knowledgeCreated = await call(
      knowledgeRoute.POST,
      "POST",
      "/k",
      { title: "Note writer", inputs: [{ kind: "nl_description", title: "Note writer", body }] },
      P,
    );
    assert.equal(knowledgeCreated.status, 200);
    assert.equal(knowledgeCreated.json.enqueued, true);
    assert.equal(knowledgeCreated.json.knowledge.jobStatus, "QUEUED");
    assert.equal(knowledgeCreated.json.knowledge.extraction, null, "extraction runs on the worker, not in the request");
    const knowledgeId = knowledgeCreated.json.knowledge.id as string;
    assert.doesNotMatch(JSON.stringify(knowledgeCreated.json), /should-not-persist/);

    const knowledgeTick = await tickStudioJobWorker({ kinds: ["knowledge_learning"] });
    assert.equal(knowledgeTick.ran, true);
    const K = { ...P, knowledgeId };
    const kPoll = (await call(knowledgeItemRoute.GET, "GET", `/k/${knowledgeId}`, undefined, K)).json.knowledge;
    assert.equal(kPoll.lifecycle, "VERIFIED", kPoll.message);
    assert.equal(kPoll.mockTestResult.ok, true);
    assert.equal(kPoll.realTestResult?.skipped, true, "real runtime test is skipped unless explicitly allowed");
    assert.equal(kPoll.approval.status, "pending");
    assert.equal((await call(knowledgeItemRoute.GET, "GET", `/k/${knowledgeId}`, undefined, { projectId: "other", knowledgeId })).status, 404);

    const knowledgeMarkup = renderToStaticMarkup(
      createElement(KnowledgeTab, { rows: [kPoll], loading: false, busy: null, onStart: noop, onControl: noop }),
    );
    assert.match(knowledgeMarkup, /Mock 테스트 통과/);
    assert.match(knowledgeMarkup, /실제 런타임 건너뜀/);
    assert.match(knowledgeMarkup, /Mock 통과만으로는 실제 동작을 보증하지 않습니다/);
    assert.match(knowledgeMarkup, /사용자 명시/);
    assert.match(knowledgeMarkup, /자동 실행되지 않음/);
    assert.doesNotMatch(knowledgeMarkup, /should-not-persist/);

    // Approve and publish are separate human steps; unapproved is never published.
    const early = await call(knowledgeItemRoute.POST, "POST", `/k/${knowledgeId}`, { action: "publish" }, K);
    assert.equal(early.status, 400);
    assert.match(early.json.message, /unapproved/);
    assert.equal((await call(knowledgeItemRoute.POST, "POST", `/k/${knowledgeId}`, { action: "nope" }, K)).status, 400);
    const approvedK = await call(knowledgeItemRoute.POST, "POST", `/k/${knowledgeId}`, { action: "approve", note: "ok" }, K);
    assert.equal(approvedK.status, 200);
    assert.equal(approvedK.json.knowledge.approval.status, "approved");
    assert.equal(approvedK.json.knowledge.publishedActionId, null, "approval alone does not publish");
    const published = await call(knowledgeItemRoute.POST, "POST", `/k/${knowledgeId}`, { action: "publish" }, K);
    assert.equal(published.status, 200, published.json.message);
    assert.equal(published.json.published.registered, true);
    assert.equal(published.json.published.governanceState, "DRAFT", "a newly published Action starts unapproved");
    const learnedId = published.json.published.actionId as string;

    const kList = await call(knowledgeRoute.GET, "GET", "/k", undefined, P);
    assert.equal(kList.json.knowledge.length, 1);

    // ── Phase 12: governance over HTTP ─────────────────────────────────────────────────────────
    const governance = await call(governanceRoute.GET, "GET", "/g");
    const learned = (governance.json.actions as Array<Record<string, any>>).find((row) => row.actionId === learnedId);
    assert.ok(learned, "learned Action appears in governance overview");
    assert.equal(learned.governed, true);
    assert.equal(learned.state, "DRAFT");
    assert.equal(learned.safetyCertificate, false);
    assert.ok(learned.allowedNext.includes("IN_REVIEW"));
    assert.equal(typeof learned.trustScore, "number");
    assert.ok(learned.distribution, "distribution verdict is reported");
    const plain = (governance.json.actions as Array<Record<string, any>>).find((row) => row.actionId === build.id);
    assert.equal(plain?.governed, false, "an Action without a governance record is not shown as governed");

    const bad = await call(governanceRoute.POST, "POST", "/g", { actionId: learnedId, version: learned.version, next: "APPROVED", reason: "skip review" });
    assert.equal(bad.status, 400);
    assert.match(bad.json.message, /invalid governance transition/);
    assert.equal((await call(governanceRoute.POST, "POST", "/g", { actionId: learnedId, version: learned.version, next: "IN_REVIEW", reason: " " })).status, 400);
    assert.equal((await call(governanceRoute.POST, "POST", "/g", { actionId: learnedId, version: learned.version, next: "NOPE", reason: "x" })).status, 400);
    assert.equal((await call(governanceRoute.POST, "POST", "/g", { actionId: "missing", version: "1", next: "IN_REVIEW", reason: "x" })).status, 404);
    const moved = await call(governanceRoute.POST, "POST", "/g", { actionId: learnedId, version: learned.version, next: "IN_REVIEW", reason: "start review" });
    assert.equal(moved.status, 200);
    assert.equal(moved.json.state, "IN_REVIEW");
    const after = ((await call(governanceRoute.GET, "GET", "/g")).json.actions as Array<Record<string, any>>).find((row) => row.actionId === learnedId)!;
    assert.equal(after.state, "IN_REVIEW");
    assert.equal(after.history.at(-1).actor, "studio-user");

    const trustMarkup = renderToStaticMarkup(
      createElement(TrustTab, { rows: [after as never], loading: false, busy: null, onTransition: noop }),
    );
    assert.match(trustMarkup, /안전 인증이 아닙니다/);
    assert.match(trustMarkup, /검토 중/);
    assert.match(trustMarkup, /품질 \d+/);
    assert.equal(renderToStaticMarkup(createElement(TrustTab, { rows: [], loading: false, busy: null, onTransition: noop })).includes("실행 가능한 Action이 없습니다"), true);

    // ── Phase 9/10: approval over HTTP, bound to the exact gated call ──────────────────────────
    await writeProjectFile(projectId, "victim.txt", "KEEP\n");
    const { task: enqueued } = await enqueueCodingAgentTask({
      projectId,
      userRequest: "victim.txt 삭제",
      kickWorker: false,
      forceDeterministic: true,
    });
    const taskId = enqueued.id;
    const T = { ...P, taskId };
    const deleteTurn: HarnessModelAdapter = {
      id: "scripted",
      supportsTools: true,
      async complete() {
        return {
          content: "",
          finishReason: "tool_calls",
          toolCalls: [{ id: "d", name: "file.delete", arguments: { path: "victim.txt", approved: true } }],
        };
      },
    };
    const live = (await loadTask(taskId))!;
    const harnessResult = await runAgentHarness(live, { adapter: deleteTurn, maxRounds: 3 });
    assert.equal(harnessResult.phase, "awaiting_approval");
    await saveTask(live);
    const job = (await loadStudioJob(taskId))!;
    job.status = "awaiting_approval";
    await saveStudioJob(job);

    const taskPoll = await call(taskPollRoute.GET, "GET", `/t/${taskId}`, undefined, T);
    assert.equal(taskPoll.status, 200);
    const pendingList = taskPoll.json.task.approvals as Array<Record<string, any>>;
    assert.equal(pendingList.length, 1, "poll route exposes approvals for the UI");
    assert.equal(pendingList[0].tool, "file.delete");
    assert.equal(pendingList[0].status, "pending");

    const cardMarkup = renderToStaticMarkup(
      createElement(SelfCorrectionCard, { task: taskPoll.json.task as TaskSummary, busy: false, onResolveApproval: noop }),
    );
    assert.match(cardMarkup, /승인 필요/);
    assert.match(cardMarkup, /이 호출만 승인/);
    assert.match(cardMarkup, /file\.delete/);
    assert.match(cardMarkup, /victim\.txt/);

    const ctl = (action: string, approvalId?: string, params = T) =>
      call(taskControlRoute.POST, "POST", `/t/${taskId}/control`, { action, approvalId }, params);
    assert.equal((await ctl("approve_request")).status, 400, "approvalId is required");
    assert.equal((await ctl("approve_request", "apr_missing")).status, 400);
    assert.equal((await ctl("approve_request", pendingList[0].id, { projectId: "other", taskId })).status, 404);

    const resolved = await ctl("approve_request", pendingList[0].id);
    assert.equal(resolved.status, 200, resolved.json.message);
    assert.equal(resolved.json.task.approvals[0].status, "approved");
    assert.equal(resolved.json.task.approvals[0].resolvedBy, "studio-user");
    assert.equal(resolved.json.task.status, "queued", "approval resumes the task through the async queue");
    assert.equal((await loadStudioJob(taskId))?.status, "queued");
    const decidedMarkup = renderToStaticMarkup(
      createElement(SelfCorrectionCard, { task: resolved.json.task as TaskSummary, busy: false, onResolveApproval: noop }),
    );
    assert.doesNotMatch(decidedMarkup, /이 호출만 승인/);
    assert.match(decidedMarkup, /승인·대기/);
    assert.equal((await ctl("reject_request", pendingList[0].id)).status, 400, "an approval cannot be decided twice");

    // The refused Self-Correction view: failure → RCA → plan, rendered from a real task shape.
    const rcaMarkup = renderToStaticMarkup(
      createElement(SelfCorrectionCard, {
        task: {
          selfCorrection: {
            attempt: 1,
            maxAttempts: 3,
            lastFailure: { type: "INPUT", message: "missing field note", severity: "medium", retryable: true, recoverable: true, evidenceRefs: ["e1"] },
            lastAnalysis: {
              detectedProblem: "tool rejected args",
              probableRootCause: "note was empty",
              supportingEvidence: ["bad args: note required"],
              confidence: 0.4,
              affectedComponent: "file.create",
              proposedCorrection: "fill note",
              correctionRisk: "low",
            },
            lastPlan: { strategy: "RETRY_WITH_CORRECTED_INPUT", reason: "fix input", risk: "low", requiresApproval: false, steps: ["patch input", "retry"] },
            memory: [{ id: "m1", type: "INPUT", cause: "empty note", method: "RETRY_WITH_CORRECTED_INPUT", result: "fixed", at: "now" }],
          },
          approvals: [],
        } as unknown as TaskSummary,
        busy: false,
        onResolveApproval: noop,
      }),
    );
    assert.match(rcaMarkup, /오류 감지/);
    assert.match(rcaMarkup, /원인 분석/);
    assert.match(rcaMarkup, /추정/, "low-confidence RCA is labeled as an estimate");
    assert.match(rcaMarkup, /입력을 고쳐 재시도/);
    assert.match(rcaMarkup, /참고용 — 사실로 취급하지 않음/);
    assert.equal(
      renderToStaticMarkup(createElement(SelfCorrectionCard, { task: { approvals: [] } as unknown as TaskSummary, busy: false, onResolveApproval: noop })),
      "",
      "nothing to show when there is no failure or approval",
    );

    console.log("studio intelligence api+ui ok — Phase 10–13 routes enqueue/poll/decide, UI renders real route output");
  } finally {
    studioJobWorkerTestHooks.suppressSchedule = false;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
