/**
 * Phase 13 — Composition on the Phase B queue, executing REAL registered Actions via the runtime.
 * Nothing here hand-writes a step result. Fixture-backed Actions are labeled fixture (mock=true), never live.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  approveCompositionRun,
  cancelCompositionRun,
  clarifyCompositionRun,
  enqueueComposition,
  executeCompositionRun,
  loadCompositionRun,
} from "../lib/action-platform/action-composition";
import {
  createGovernanceRecord,
  runFullTrustPipeline,
  saveGovernanceRecord,
  transitionGovernance,
} from "../lib/action-platform/action-trust";
import {
  loadStudioJob,
  studioJobWorkerTestHooks,
  tickStudioJobWorker,
} from "../lib/action-platform/coding-agent/async-job";
import { artifactPath, executeAction, readEvidence } from "../lib/action-platform/runtime";
import { platformRoot, ensureDir, writeJson } from "../lib/action-platform/store";
import { makeAction } from "./_studio-fixture-action";


const GOAL = "엑셀 표 만들고 검증해줘";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-comp-async-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  studioJobWorkerTestHooks.suppressSchedule = true;
  try {
    const build = await makeAction({ id: "demo.sheet.build", name: "Sheet build", tags: ["xlsx", "spreadsheet"] });
    const verify = await makeAction({ id: "demo.sheet.verify", name: "Sheet verify", tags: ["verify", "spreadsheet"] });
    const suspended = await makeAction({ id: "demo.sheet.suspended", name: "Sheet suspended", tags: ["xlsx", "spreadsheet"] });

    // Real Phase 12 governance on disk: suspended Action must be excluded by trust-aware ranking.
    let gov = runFullTrustPipeline({ manifest: suspended, record: createGovernanceRecord({ manifest: suspended }), hasVerificationEvidence: true });
    gov = transitionGovernance({ record: gov, next: "IN_REVIEW", reason: "r", actor: "t" });
    gov = transitionGovernance({ record: gov, next: "APPROVED", reason: "ok", actor: "t" });
    gov = transitionGovernance({ record: gov, next: "SUSPENDED", reason: "incident", actor: "t" });
    await saveGovernanceRecord(gov);

    // 1. Happy path: enqueue → claimed worker → plan → real execution of 2 Actions → verify.
    const { run: queuedRun, job: queuedJob } = await enqueueComposition({
      projectId: "p1",
      goal: GOAL,
      allowActionIds: [build.id, verify.id, suspended.id],
      kickWorker: false,
    });
    assert.equal(queuedRun.status, "queued");
    assert.equal(queuedJob.kind, "composition");
    assert.equal(queuedJob.status, "queued");

    const tick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(tick.ran, true);
    assert.equal(tick.status, "completed");

    const run = (await loadCompositionRun(queuedRun.id))!;
    assert.equal(run.status, "completed", run.message);
    assert.equal(run.plan?.nodes.length, 2, "two Actions composed (suspended excluded)");
    assert.ok(
      run.ranked.some((row) => row.actionId === suspended.id && row.excluded && row.excludeReason === "SUSPENDED"),
      "suspended Action excluded by trust-aware ranking",
    );
    assert.equal(run.stepResults.length, 2);
    for (const step of run.stepResults) {
      assert.equal(step.ok, true);
      assert.equal(step.mock, true, "fixture data is labeled mock, never live");
      assert.equal(step.evidenceRefs.length, 1);
      assert.ok(step.executionId);
      const evidence = await readEvidence(step.evidenceRefs[0]);
      assert.equal(evidence?.verified, true, "evidence record exists and is verified");
      assert.ok(existsSync(artifactPath(step.executionId!)), "runtime wrote a real artifact");
    }
    assert.equal(run.finalVerification?.ok, true);
    assert.match(run.message, /0 live, 2 fixture/);
    assert.equal((await loadStudioJob(run.id))?.status, "completed");

    // 2. Re-running a completed run never repeats side effects.
    let calls = 0;
    const before = run.stepResults.length;
    await executeCompositionRun(run, {
      getManifest: async (id) => (id === build.id ? build : id === verify.id ? verify : null),
      execute: async (...args) => {
        calls += 1;
        return executeAction(...args);
      },
    });
    assert.equal(calls, 0, "completed steps are not re-executed");
    assert.equal(run.stepResults.length, before);

    // 3. Real runtime failure: required input never invented → step fails, run fails, no fake success.
    const needs = await makeAction({ id: "demo.needs.input", name: "Needs input", tags: ["xlsx", "spreadsheet", "verify"], required: ["subject"] });
    const failing = await enqueueComposition({ projectId: "p1", goal: GOAL, allowActionIds: [needs.id], kickWorker: false });
    const failTick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(failTick.status, "failed");
    const failRun = (await loadCompositionRun(failing.run.id))!;
    assert.equal(failRun.status, "failed");
    assert.equal(failRun.stepResults[0]?.ok, false);
    assert.equal(failRun.finalVerification?.ok, false);
    assert.ok(failRun.replanLog.some((row) => row.decision === "RETRY"), "retried once");
    assert.ok(failRun.replanLog.some((row) => row.decision === "STOP_AND_REPORT"), "same error → stop, not blind retry");
    assert.equal((await loadStudioJob(failRun.id))?.status, "failed");

    // 4. Approval gate: confirmation-required step does not run until a human approves.
    const risky = await makeAction({ id: "demo.risky.write", name: "Risky write", tags: ["xlsx", "spreadsheet", "verify"], confirm: true });
    const gated = await enqueueComposition({ projectId: "p1", goal: GOAL, allowActionIds: [risky.id], kickWorker: false });
    const gatedTick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(gatedTick.status, "awaiting_approval");
    const gatedRun = (await loadCompositionRun(gated.run.id))!;
    assert.equal(gatedRun.status, "awaiting_approval");
    assert.equal(gatedRun.stepResults.length, 0, "nothing executed before approval");
    assert.equal(gatedRun.approval?.approvedAt, null);
    assert.equal((await tickStudioJobWorker({ kinds: ["composition"] })).ran, false, "awaiting job is not claimable");

    await approveCompositionRun({ runId: gatedRun.id, approvedBy: "user-1", kickWorker: false });
    const approvedTick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(approvedTick.status, "completed");
    const approvedRun = (await loadCompositionRun(gatedRun.id))!;
    assert.equal(approvedRun.status, "completed", approvedRun.message);
    assert.equal(approvedRun.approval?.approvedBy, "user-1");
    assert.equal(approvedRun.stepResults[0]?.ok, true);

    // 5. Cancel mid-run: fence bump stops the executor before any step runs.
    const cancelMe = await enqueueComposition({ projectId: "p1", goal: GOAL, allowActionIds: [build.id, verify.id], kickWorker: false });
    studioJobWorkerTestHooks.afterPhase = async (jobId, phase) => {
      if (jobId === cancelMe.run.id && phase === "executing") await cancelCompositionRun(jobId);
    };
    const cancelTick = await tickStudioJobWorker({ kinds: ["composition"] });
    delete studioJobWorkerTestHooks.afterPhase;
    assert.equal(cancelTick.status, "cancelled");
    const cancelled = (await loadCompositionRun(cancelMe.run.id))!;
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.stepResults.length, 0);
    assert.equal((await loadStudioJob(cancelled.id))?.status, "cancelled");

    // 6. Clarification: missing file path is asked, then re-planned from the user's answer.
    const clar = await enqueueComposition({ projectId: "p1", goal: "파일 읽어줘", allowActionIds: [build.id], kickWorker: false });
    const clarTick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(clarTick.status, "awaiting_approval");
    const clarRun = (await loadCompositionRun(clar.run.id))!;
    assert.equal(clarRun.status, "awaiting_clarification");
    assert.ok(clarRun.understanding?.clarifyingQuestions.length);
    await clarifyCompositionRun({ runId: clarRun.id, answers: "notes.txt", kickWorker: false });
    await tickStudioJobWorker({ kinds: ["composition"] });
    const clarAfter = (await loadCompositionRun(clar.run.id))!;
    assert.equal(clarAfter.understanding?.clarifyingQuestions.length, 0, "answer resolves the question; nothing invented");

    // 7. No matching Action → honest failure with a Studio create hint.
    const none = await enqueueComposition({ projectId: "p1", goal: "그림판에 로켓 그려줘", allowActionIds: [build.id], kickWorker: false });
    const noneTick = await tickStudioJobWorker({ kinds: ["composition"] });
    assert.equal(noneTick.status, "failed");
    assert.match((await loadCompositionRun(none.run.id))!.message, /No matching Hub Actions/);

    console.log("studio composition async ok — Phase 13 real multi-Action e2e (fixture data, real runtime)");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
