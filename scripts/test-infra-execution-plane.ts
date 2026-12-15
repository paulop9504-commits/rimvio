/**
 * Phase A infra gates — execution plane classification + no premature queue tech.
 * Real assertions against package.json and Core wire (not a mock essay).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  AGENT_JOB_CONTROL_OPS,
  classifyExecutionPlane,
  createLocalProcessAdapter,
  evaluateQueueTechIntroduction,
  EXECUTION_PLANE_METRIC_KINDS,
  FORBIDDEN_QUEUE_PACKAGES_UNTIL_GATED,
  isTerminalJobStatus,
  listPlannedExecutionAdapters,
  shouldEnqueueAsAsyncJob,
} from "../lib/rimvio-core/execution-plane";

async function main(): Promise<void> {
  assert.equal(classifyExecutionPlane("interactive_short"), "web_request");
  assert.equal(shouldEnqueueAsAsyncJob("interactive_short"), false);

  for (const kind of [
    "studio_coding_loop",
    "studio_terminal",
    "sandbox_browser",
    "composition_workflow",
    "spine_long_execute",
  ] as const) {
    assert.equal(classifyExecutionPlane(kind), "agent_job_worker", kind);
    assert.equal(shouldEnqueueAsAsyncJob(kind), true, kind);
  }

  assert.equal(isTerminalJobStatus("completed"), true);
  assert.equal(isTerminalJobStatus("failed"), true);
  assert.equal(isTerminalJobStatus("cancelled"), true);
  assert.equal(isTerminalJobStatus("running"), false);
  assert.equal(isTerminalJobStatus("paused"), false);

  assert.ok(AGENT_JOB_CONTROL_OPS.includes("cancel"));
  assert.ok(AGENT_JOB_CONTROL_OPS.includes("resume"));
  assert.ok(AGENT_JOB_CONTROL_OPS.includes("retry"));
  assert.ok(EXECUTION_PLANE_METRIC_KINDS.includes("job_duration_ms"));
  assert.ok(EXECUTION_PLANE_METRIC_KINDS.includes("queue_wait_ms"));

  const local = createLocalProcessAdapter();
  assert.equal(local.kind, "local_process");
  assert.equal(local.supportsCancel, true);

  const planned = listPlannedExecutionAdapters();
  assert.ok(planned.some((a) => a.kind === "vercel_sandbox"));
  assert.ok(planned.some((a) => a.kind === "aws"));
  assert.ok(planned.some((a) => a.kind === "cloudflare"));

  const blocked = evaluateQueueTechIntroduction({
    timeoutHitRate7d: 0,
    concurrentJobsPeak: 0,
    queueWaitP95Sec: 0,
    resumeFailureAfterDeploy: false,
    opsRunbookReady: false,
  });
  assert.equal(blocked.introduceQueueTech, false);
  assert.ok(blocked.reasons.includes("ops_runbook_not_ready") || blocked.reasons.includes("no_measured_bottleneck"));

  const incomplete = evaluateQueueTechIntroduction({
    timeoutHitRate7d: 0.1,
    concurrentJobsPeak: 1,
    queueWaitP95Sec: 5,
    resumeFailureAfterDeploy: false,
    opsRunbookReady: true,
  });
  assert.equal(incomplete.introduceQueueTech, false);
  assert.ok(incomplete.preferVercelNativeFirst);

  const ready = evaluateQueueTechIntroduction({
    timeoutHitRate7d: 0.1,
    concurrentJobsPeak: 8,
    queueWaitP95Sec: 45,
    resumeFailureAfterDeploy: true,
    opsRunbookReady: true,
  });
  assert.equal(ready.introduceQueueTech, true);
  assert.equal(ready.preferVercelNativeFirst, true);

  const pkgRaw = await readFile(path.join(process.cwd(), "package.json"), "utf8");
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const names = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ]);
  for (const forbidden of FORBIDDEN_QUEUE_PACKAGES_UNTIL_GATED) {
    assert.equal(names.has(forbidden), false, `must not depend on ${forbidden} until gates trip`);
  }

  const runtimeSrc = await readFile(
    path.join(process.cwd(), "lib/workstream/rimvio-agent-runtime.ts"),
    "utf8",
  );
  assert.match(runtimeSrc, /enterRimvioAgentRuntime/);

  const controlSrc = await readFile(
    path.join(process.cwd(), "app/api/platform/studio/projects/[projectId]/agent/tasks/[taskId]/control/route.ts"),
    "utf8",
  );
  assert.match(controlSrc, /cancelTask/);
  assert.match(controlSrc, /resumeTask/);
  assert.match(controlSrc, /pauseTask/);

  const workflowSrc = await readFile(
    path.join(process.cwd(), "lib/resource-composition/workflow-control.ts"),
    "utf8",
  );
  assert.match(workflowSrc, /pause/);
  assert.match(workflowSrc, /resume/);
  assert.match(workflowSrc, /cancel/);
  assert.match(workflowSrc, /retry/);
  assert.match(workflowSrc, /does not start another Agent Runtime/i);

  console.log("test-infra-execution-plane: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
