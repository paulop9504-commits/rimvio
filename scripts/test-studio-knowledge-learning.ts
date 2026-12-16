/**
 * Phase 11 — Knowledge → Action candidate pipeline (real extract/test/approve; no mock-as-published).
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  claimNextStudioJob,
  fencedProgressStudioJob,
  loadStudioJob,
  saveStudioJob,
  studioJobWorkerTestHooks,
} from "../lib/action-platform/coding-agent/async-job";
import {
  approveKnowledge,
  cancelKnowledgeJob,
  createKnowledgeRecord,
  extractKnowledge,
  ingestKnowledgeInput,
  maskSecretsAndPii,
  publishApprovedKnowledge,
  loadKnowledgeRecord,
  tickKnowledgeWorker,
} from "../lib/action-platform/knowledge-learning";
import { DESKTOP_PAINT_DRAW_ACTION_ID } from "../lib/action-platform/hub-packages/desktop-paint-draw";
import { getExecutableAction } from "../lib/action-platform/registry";
import { executeAction } from "../lib/action-platform/runtime";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-know-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  studioJobWorkerTestHooks.suppressSchedule = true;
  try {
    assert.match(maskSecretsAndPii("api_key=sk-secret-123 email me@x.com"), /\[redacted\]/);

    const input = ingestKnowledgeInput({
      projectId: "p1",
      kind: "nl_description",
      title: "Workspace note writer",
      body: [
        "Intent: Write a short note file in the project",
        "Domain: workspace.file",
        "Input: note",
        "Output: path",
        "Step 1: validate note text",
        "Step 2: write NOTES.md",
        "Verification: file_exists",
        "Permission: project.write",
        "api_key=should-not-persist",
      ].join("\n"),
    });
    assert.doesNotMatch(input.body, /should-not-persist/);

    const extraction = extractKnowledge([input]);
    assert.equal(extraction.intent.provenance, "user_stated");
    assert.ok(extraction.domain.provenance === "doc_confirmed" || extraction.domain.value);
    assert.ok(extraction.verificationCriteria.value?.length);
    assert.ok(
      extraction.domain.provenance === "ai_inferred" ||
        extraction.domain.provenance === "user_stated" ||
        extraction.domain.provenance === "doc_confirmed" ||
        extraction.recoveryStrategy.provenance === "ai_inferred",
    );

    const catalog = [
      { id: DESKTOP_PAINT_DRAW_ACTION_ID, name: "Paint", description: "desktop paint", tags: ["paint"] },
    ];

    // Enqueue → Phase B queue (kind=knowledge_learning). No inline execution.
    const record = await createKnowledgeRecord({
      projectId: "p1",
      title: "Note writer knowledge",
      inputs: [input],
      catalog,
      kickWorker: false,
    });
    assert.equal(record.jobStatus, "QUEUED");
    const queuedJob = await loadStudioJob(record.id);
    assert.equal(queuedJob?.kind, "knowledge_learning");
    assert.equal(queuedJob?.status, "queued");
    assert.equal(queuedJob?.fenceToken, 0);

    // Duplicate-claim race: two workers claim the same queued job, exactly one wins.
    const [a, b] = await Promise.all([
      claimNextStudioJob({ workerId: "wA", kinds: ["knowledge_learning"] }),
      claimNextStudioJob({ workerId: "wB", kinds: ["knowledge_learning"] }),
    ]);
    assert.equal([a, b].filter((r) => r.ok).length, 1, "exactly one claim wins");
    const winner = (a.ok ? a : b) as Extract<typeof a, { ok: true }>;
    assert.equal(winner.fenceToken, 1);

    // Lease expiry → reclaim bumps the fence; the stale worker's fenced write is rejected.
    const reclaimed = await claimNextStudioJob({
      workerId: "wC",
      kinds: ["knowledge_learning"],
      nowMs: Date.now() + 10 * 60_000,
    });
    assert.equal(reclaimed.ok, true);
    assert.equal(reclaimed.ok && reclaimed.fenceToken, 2);
    const stale = await fencedProgressStudioJob({
      jobId: record.id,
      workerId: winner.workerId,
      fenceToken: winner.fenceToken,
      status: "running",
      progress: { phase: "EXTRACTING" },
    });
    assert.equal(stale.ok, false, "stale worker must be fenced out");
    // Give the lease back so the real worker tick below can claim it.
    const afterReclaim = await loadStudioJob(record.id);
    assert.ok(afterReclaim);
    afterReclaim.leaseExpiresAt = new Date(Date.now() - 1_000).toISOString();
    await saveStudioJob(afterReclaim);

    const tick1 = await tickKnowledgeWorker({});
    assert.equal(tick1.ran, true);
    assert.equal(tick1.knowledgeId, record.id);
    assert.equal(tick1.status, "awaiting_approval");

    const ran = (await loadKnowledgeRecord(record.id))!;
    assert.equal(ran.jobStatus, "WAITING_FOR_APPROVAL");
    assert.equal(ran.lifecycle, "VERIFIED");
    assert.equal(ran.mockTestResult?.ok, true);
    assert.equal(ran.realTestResult?.skipped, true, "real test is skipped, never faked");
    assert.ok(ran.candidates.length >= 1);
    assert.ok(ran.actionLinks.length >= 1);
    assert.ok(ran.candidates[0]?.generatedCode?.includes("DRAFT"));
    assert.ok(ran.candidates[0]?.harnessBinding === "studio_agent_harness");
    const doneJob = await loadStudioJob(record.id);
    assert.equal(doneJob?.status, "awaiting_approval");
    assert.equal(doneJob?.progress.phase, "WAITING_FOR_APPROVAL");

    // Block Hub publish before approval
    await assert.rejects(() => publishApprovedKnowledge({ knowledgeId: ran.id }), /unapproved/i);

    const approved = await approveKnowledge({ knowledgeId: ran.id, note: "human ok" });
    assert.equal(approved.lifecycle, "APPROVED");
    const published = await publishApprovedKnowledge({ knowledgeId: ran.id });
    assert.equal(published.record.lifecycle, "PUBLISHED");
    assert.ok(published.version);
    const actionJson = await readFile(path.join(published.packagePath, "action.json"), "utf8");
    assert.match(actionJson, /learned\.|workspace/);
    assert.equal((await loadStudioJob(record.id))?.status, "completed", "publish completes the job");

    // The learned Action is really registered and really runs (fixture data, real runtime + evidence).
    assert.equal(published.registered, true);
    assert.equal(published.governanceState, "DRAFT", "new learned Action is not auto-approved");
    const registered = await getExecutableAction(published.actionId);
    assert.ok(registered, "learned Action is executable via the Hub registry");
    const learnedRun = await executeAction(registered, { note: "phase11-e2e" }, { recordUsage: false });
    assert.equal(learnedRun.status, "succeeded");
    assert.equal(learnedRun.verified, true);
    assert.ok(learnedRun.evidenceId, "execution has evidence");
    assert.equal(learnedRun.dataMode, "fixture", "fixture data is labeled fixture, not live");

    // Docs extract + Hub reuse for paint — through the worker as well.
    const paintIn = ingestKnowledgeInput({
      projectId: "p1",
      kind: "document",
      title: "Paint rocket",
      body: "Intent: Draw rocket in Paint\nDomain: desktop.paint\nVerification: artifact_verified",
    });
    const paintRec = await createKnowledgeRecord({
      projectId: "p1",
      title: "paint",
      inputs: [paintIn],
      catalog: [{ id: DESKTOP_PAINT_DRAW_ACTION_ID, name: "Paint draw", tags: ["paint"] }],
      kickWorker: false,
    });
    await tickKnowledgeWorker({});
    const paintOut = (await loadKnowledgeRecord(paintRec.id))!;
    assert.equal(paintOut.candidates[0]?.reuseActionId, DESKTOP_PAINT_DRAW_ACTION_ID);

    // Cancel while queued: never runs, fence bumped, worker finds nothing.
    const cancelIn = ingestKnowledgeInput({
      projectId: "p1",
      kind: "nl_description",
      title: "cancel me",
      body: "Intent: something\nDomain: workspace.file",
    });
    const cancelRec = await createKnowledgeRecord({ projectId: "p1", title: "c", inputs: [cancelIn], kickWorker: false });
    const cancelled = await cancelKnowledgeJob(cancelRec.id);
    assert.equal(cancelled?.jobStatus, "CANCELLED");
    assert.equal((await loadStudioJob(cancelRec.id))?.status, "cancelled");
    assert.equal((await tickKnowledgeWorker({})).ran, false);

    const mkKnow = (title: string) =>
      createKnowledgeRecord({
        projectId: "p1",
        title,
        inputs: [
          ingestKnowledgeInput({
            projectId: "p1",
            kind: "nl_description",
            title,
            body: "Intent: list files\nDomain: workspace.file\nStep 1: list",
          }),
        ],
        kickWorker: false,
      });

    // Cancel after claim but before the first fenced write: the worker never starts the pipeline.
    const preRec = await mkKnow("pre");
    studioJobWorkerTestHooks.beforeExecute = async (jobId) => {
      if (jobId === preRec.id) await cancelKnowledgeJob(preRec.id);
    };
    const preTick = await tickKnowledgeWorker({});
    delete studioJobWorkerTestHooks.beforeExecute;
    assert.equal(preTick.ran, false);
    assert.equal(preTick.reason, "cancelled");
    const preAfter = (await loadKnowledgeRecord(preRec.id))!;
    assert.equal(preAfter.jobStatus, "CANCELLED");
    assert.equal(preAfter.extraction, null, "cancelled before any phase ran");
    await assert.rejects(() => approveKnowledge({ knowledgeId: preRec.id }), /cancelled/);

    // Cancel mid-run: cancelled right after EXTRACTING is reported → the next checkpoint stops the pipeline.
    const midRec = await mkKnow("mid");
    studioJobWorkerTestHooks.afterPhase = async (jobId, phase) => {
      if (jobId === midRec.id && phase === "EXTRACTING") await cancelKnowledgeJob(midRec.id);
    };
    const midTick = await tickKnowledgeWorker({});
    delete studioJobWorkerTestHooks.afterPhase;
    assert.equal(midTick.status, "cancelled");
    const midAfter = (await loadKnowledgeRecord(midRec.id))!;
    assert.equal(midAfter.jobStatus, "CANCELLED");
    assert.equal(midAfter.candidates.length, 0, "stopped before decomposition");
    assert.notEqual(midAfter.lifecycle, "VERIFIED");
    assert.equal((await loadStudioJob(midRec.id))?.status, "cancelled");
    // Worker tick end-to-end for a fresh job.
    const queued = await createKnowledgeRecord({
      projectId: "p1",
      title: "worker",
      inputs: [
        ingestKnowledgeInput({
          projectId: "p1",
          kind: "nl_description",
          title: "w",
          body: "Intent: list files\nDomain: workspace.file\nStep 1: list",
        }),
      ],
      kickWorker: false,
    });
    const tick = await tickKnowledgeWorker({});
    assert.equal(tick.ran, true);
    assert.equal(tick.knowledgeId, queued.id);
    console.log("studio knowledge learning ok — Phase 11");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
