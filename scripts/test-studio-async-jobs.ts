/**
 * Phase B — Studio async Jobs with real Coding Agent harness (deterministic Guide).
 * No mock worker / status-only completion.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createProject } from "../lib/action-platform/studio";
import {
  enqueueCodingAgentTask,
  loadStudioJob,
  resetStudioJobWorkerTestHooks,
  studioJobWorkerTestHooks,
  tickStudioJobWorker,
  claimNextStudioJob,
  heartbeatStudioJob,
  fencedFinalizeStudioJob,
  clearStudioJobsForTests,
  toStudioPollStatus,
} from "../lib/action-platform/coding-agent/async-job";
import { loadTask as loadAgentTask, saveTask } from "../lib/action-platform/coding-agent/task-store";
import {
  cancelTask as cancelAgentTask,
  resumeTask as resumeAgentTask,
} from "../lib/action-platform/coding-agent/orchestrator";
import { resetServiceRoleClientCacheForTests } from "../lib/supabase/admin";

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-studio-async-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  resetServiceRoleClientCacheForTests();
  clearStudioJobsForTests();
  resetStudioJobWorkerTestHooks();
  studioJobWorkerTestHooks.suppressSchedule = true;

  const results: string[] = [];

  try {
    // --- 1 short coding job ---
    {
      const project = await createProject("async-short");
      const { task, job } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "간단한 가격 비교 Action을 만들어줘",
        mode: "rimvio_guide",
        forceDeterministic: true,
        kickWorker: false,
      });
      assert.equal(job.status, "queued");
      assert.equal(task.status, "queued");
      const ran = await tickStudioJobWorker({ projectId: project.id, workerId: "w-short" });
      assert.equal(ran.ran, true);
      assert.equal(ran.status, "completed");
      const finished = await loadAgentTask(task.id);
      assert.ok(finished);
      assert.equal(finished!.status, "completed");
      assert.ok(
        finished!.createdFiles.length + finished!.modifiedFiles.length > 0,
        "real harness must write files",
      );
      assert.equal((await loadStudioJob(task.id))?.status, "completed");
      results.push("1 short coding job: ok");
    }

    // --- 2 long coding job (multi-stage guide + heartbeats) ---
    {
      clearStudioJobsForTests();
      resetStudioJobWorkerTestHooks();
      studioJobWorkerTestHooks.suppressSchedule = true;
      studioJobWorkerTestHooks.leaseMs = 5_000;
      studioJobWorkerTestHooks.heartbeatMs = 200;
      let beats = 0;
      studioJobWorkerTestHooks.beforeExecute = async () => {
        await sleep(50);
      };
      studioJobWorkerTestHooks.afterHeartbeat = async () => {
        beats += 1;
      };
      const project = await createProject("async-long");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "쿠팡 가격 검색 Action을 Rimvio Guide로 길게 작성해줘",
        mode: "rimvio_guide",
        forceDeterministic: true,
        kickWorker: false,
      });
      const ran = await tickStudioJobWorker({ projectId: project.id, workerId: "w-long", leaseMs: 5_000 });
      assert.equal(ran.status, "completed");
      const finished = await loadAgentTask(task.id);
      assert.equal(finished?.status, "completed");
      assert.ok((finished?.executionPlan.length ?? 0) >= 3, "long job has multi-step plan");
      results.push(`2 long coding job: ok (heartbeats=${beats})`);
      resetStudioJobWorkerTestHooks();
      studioJobWorkerTestHooks.suppressSchedule = true;
    }

    // --- 3 work continues after HTTP disconnect (enqueue then later tick) ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-disconnect");
      const { task, job } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "가이드 모드 Action scaffold",
        forceDeterministic: true,
        kickWorker: false,
      });
      assert.equal(job.status, "queued");
      await sleep(30);
      assert.equal((await loadStudioJob(task.id))?.status, "queued");
      const ran = await tickStudioJobWorker({ projectId: project.id });
      assert.equal(ran.status, "completed");
      assert.equal((await loadAgentTask(task.id))?.status, "completed");
      results.push("3 continues after HTTP disconnect: ok");
    }

    // --- 4 two-worker claim race ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-race");
      await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "race claim",
        forceDeterministic: true,
        kickWorker: false,
      });
      const [a, b] = await Promise.all([
        claimNextStudioJob({ workerId: "race-a" }),
        claimNextStudioJob({ workerId: "race-b" }),
      ]);
      assert.equal([a, b].filter((x) => x.ok).length, 1, "exactly one claim wins");
      assert.equal([a, b].filter((x) => !x.ok).length, 1, "exactly one claim loses");
      results.push("4 two-worker claim race: ok");
    }

    // --- 5 heartbeat stop + 6 lease expiry + fencing ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-lease");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "lease test",
        forceDeterministic: true,
        kickWorker: false,
      });
      const first = await claimNextStudioJob({ workerId: "old-worker", leaseMs: 40 });
      assert.ok(first.ok);
      await sleep(60);
      const second = await claimNextStudioJob({ workerId: "new-worker", leaseMs: 5_000 });
      assert.ok(second.ok, "expired lease must be reclaimable");
      if (!first.ok || !second.ok) throw new Error("claim failed");
      assert.ok(second.fenceToken > first.fenceToken, "fence must advance");
      const stale = await fencedFinalizeStudioJob({
        jobId: task.id,
        workerId: "old-worker",
        fenceToken: first.fenceToken,
        status: "completed",
      });
      assert.equal(stale.ok, false, "stale worker finalize rejected");
      if (stale.ok) throw new Error("expected fence reject");
      assert.equal(stale.reason, "fence_rejected");
      const okBeat = await heartbeatStudioJob({
        jobId: task.id,
        workerId: "new-worker",
        fenceToken: second.fenceToken,
        leaseMs: 5_000,
      });
      assert.equal(okBeat.ok, true);
      const deadBeat = await heartbeatStudioJob({
        jobId: task.id,
        workerId: "old-worker",
        fenceToken: first.fenceToken,
      });
      assert.equal(deadBeat.ok, false);
      results.push("5 heartbeat stop + 6 lease expiry fencing: ok");
    }

    // --- 7 worker restart (reclaim after crash) ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-restart");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "restart Action",
        forceDeterministic: true,
        kickWorker: false,
      });
      const claimed = await claimNextStudioJob({ workerId: "crashed", leaseMs: 30 });
      assert.ok(claimed.ok);
      await sleep(40);
      const ran = await tickStudioJobWorker({ projectId: project.id, workerId: "restarted", leaseMs: 10_000 });
      assert.equal(ran.ran, true);
      assert.equal(ran.status, "completed");
      assert.equal((await loadAgentTask(task.id))?.status, "completed");
      results.push("7 worker restart: ok");
    }

    // --- 8 user cancel ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-cancel");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "cancel me",
        forceDeterministic: true,
        kickWorker: false,
      });
      await claimNextStudioJob({ workerId: "c1", leaseMs: 10_000 });
      const cancelled = await cancelAgentTask(task.id);
      assert.equal(cancelled?.status, "cancelled");
      assert.equal((await loadStudioJob(task.id))?.status, "cancelled");
      const ran = await tickStudioJobWorker({ projectId: project.id, workerId: "c2" });
      assert.equal(ran.ran, false);
      results.push("8 user cancel: ok");
    }

    // --- 9 resume after approval wait ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-resume");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "approval wait Action",
        forceDeterministic: true,
        kickWorker: false,
      });
      const claimed = await claimNextStudioJob({ workerId: "appr", leaseMs: 10_000 });
      assert.ok(claimed.ok);
      if (!claimed.ok) throw new Error("claim");
      await fencedFinalizeStudioJob({
        jobId: task.id,
        workerId: claimed.workerId,
        fenceToken: claimed.fenceToken,
        status: "awaiting_approval",
        progress: { message: "need approval" },
      });
      const t = await loadAgentTask(task.id);
      assert.ok(t);
      t!.status = "waiting_approval";
      await saveTask(t!);
      assert.equal(toStudioPollStatus("waiting_approval"), "awaiting_approval");
      assert.equal((await loadStudioJob(task.id))?.status, "awaiting_approval");
      studioJobWorkerTestHooks.suppressSchedule = true;
      const resumed = await resumeAgentTask(task.id);
      assert.ok(resumed);
      assert.equal((await loadStudioJob(task.id))?.status, "queued");
      const ran = await tickStudioJobWorker({ projectId: project.id, workerId: "after-appr" });
      assert.equal(ran.status, "completed");
      results.push("9 resume after approval wait: ok");
    }

    // --- 10 duplicate execution prevention ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-dup");
      await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "dup",
        forceDeterministic: true,
        kickWorker: false,
      });
      const first = await claimNextStudioJob({ workerId: "d1", leaseMs: 60_000 });
      assert.ok(first.ok);
      const second = await claimNextStudioJob({ workerId: "d2", leaseMs: 60_000 });
      assert.equal(second.ok, false);
      results.push("10 duplicate execution prevention: ok");
    }

    // --- 11 Supabase connection error (dual-write soft-fail; local SSOT continues) ---
    {
      clearStudioJobsForTests();
      process.env.SUPABASE_SERVICE_ROLE_KEY = "invalid-key-for-test";
      resetServiceRoleClientCacheForTests();
      const project = await createProject("async-sb");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "supabase soft fail",
        forceDeterministic: true,
        kickWorker: false,
      });
      assert.equal((await loadStudioJob(task.id))?.status, "queued");
      const ran = await tickStudioJobWorker({ projectId: project.id });
      assert.equal(ran.status, "completed");
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      resetServiceRoleClientCacheForTests();
      results.push("11 Supabase connection error soft-fail: ok");
    }

    // --- 12 Studio UI reconnect restores state (poll by task id) ---
    {
      clearStudioJobsForTests();
      const project = await createProject("async-ui");
      const { task } = await enqueueCodingAgentTask({
        projectId: project.id,
        userRequest: "ui reconnect",
        forceDeterministic: true,
        kickWorker: false,
      });
      await tickStudioJobWorker({ projectId: project.id });
      const reloaded = await loadAgentTask(task.id);
      const job = await loadStudioJob(task.id);
      assert.ok(reloaded);
      assert.equal(job?.status, "completed");
      assert.equal(toStudioPollStatus(reloaded!.status), "completed");
      assert.ok(reloaded!.message.length > 0);
      results.push("12 Studio UI reconnect restores state: ok");
    }

    console.log("test-studio-async-jobs: ok");
    for (const line of results) console.log(`  ${line}`);
  } finally {
    resetStudioJobWorkerTestHooks();
    clearStudioJobsForTests();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetServiceRoleClientCacheForTests();
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
