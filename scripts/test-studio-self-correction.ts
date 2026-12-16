/**
 * Phase 10 — Self-Correction & Autonomous Debugging (real logic, no mock success).
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  analyzeRootCause,
  applyControlledCorrection,
  detectFailure,
  emptySelfCorrectionState,
  finishCorrectionCycle,
  planCorrection,
  restorePreChange,
  retryControllerAllows,
  runRegressionChecks,
} from "../lib/action-platform/coding-agent/self-correction";
import {
  runAgentHarness,
  type HarnessModelAdapter,
  type HarnessModelTurn,
} from "../lib/action-platform/coding-agent/harness";
import { createEmptyTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";
import type { ToolExecutionResult } from "../lib/action-platform/coding-agent/types";

function scripted(turns: HarnessModelTurn[]): HarnessModelAdapter {
  let calls = 0;
  return {
    id: "sc-test",
    supportsTools: true,
    async complete() {
      calls += 1;
      return turns[Math.min(calls - 1, turns.length - 1)] ?? { content: "done", toolCalls: [], finishReason: "stop" };
    },
  };
}

function failedResult(overrides: Partial<ToolExecutionResult> = {}): ToolExecutionResult {
  return {
    executionId: "tex_1",
    toolId: "project.read_file",
    status: "failed",
    inputSummary: "path=missing.txt",
    output: {},
    error: "missing missing.txt",
    evidenceRefs: ["evt_1"],
    startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    durationMs: 3,
    observed: true,
    processOk: false,
    goalOk: false,
    ...overrides,
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-sc-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("self-correction");
    await writeProjectFile(project.id, "ok.txt", "alive\n");

    // Detection classes
    const task = await createEmptyTask({ projectId: project.id, userRequest: "sc", mode: "normal" });
    task.selfCorrection = emptySelfCorrectionState();

    const codeFail = detectFailure({
      result: failedResult({ error: "TypeError: x is not defined", toolId: "terminal.run" }),
      task,
    });
    assert.equal(codeFail?.type, "CODE");

    const inputFail = detectFailure({
      result: failedResult({ status: "rejected_schema", error: "bad args: missing required field: path" }),
      task,
    });
    assert.equal(inputFail?.type, "INPUT");

    const harnessFail = detectFailure({
      result: failedResult({ status: "rejected_unregistered", error: "unregistered tool" }),
      task,
    });
    assert.equal(harnessFail?.type, "HARNESS");
    assert.equal(harnessFail?.recoverable, false);

    const runtimeFail = detectFailure({
      result: failedResult({ status: "timeout", error: "ENOENT spawn" }),
      task,
    });
    assert.equal(runtimeFail?.type, "RUNTIME");

    const verifyFail = detectFailure({
      result: failedResult({
        status: "succeeded",
        processOk: true,
        goalOk: false,
        toolId: "action.verify",
        error: null,
      }),
      task,
    });
    assert.equal(verifyFail?.type, "VERIFICATION");

    // RCA without evidence stays low confidence
    const weak = analyzeRootCause({
      failure: {
        ...inputFail!,
        evidenceRefs: [],
      },
      task,
      logs: [],
    });
    assert.ok(weak.confidence < 0.4);
    assert.match(weak.probableRootCause, /insufficient evidence/i);

    const rca = analyzeRootCause({ failure: inputFail!, task, logs: ["bad args"] });
    assert.ok(rca.supportingEvidence.length > 0);
    assert.ok(rca.confidence >= 0.5);
    const plan = planCorrection({ failure: inputFail!, analysis: rca, lastInput: { path: "../etc/passwd" } });
    assert.equal(plan.strategy, "RETRY_WITH_CORRECTED_INPUT");
    assert.ok(plan.correctedInput);
    assert.equal(String(plan.correctedInput?.path).includes(".."), false);

    // Unauthorized path blocked
    const blocked = await applyControlledCorrection({
      task,
      failure: inputFail!,
      plan: {
        ...plan,
        correctedInput: { path: "C:\\Windows\\system32\\config" },
        strategy: "RETRY_WITH_CORRECTED_INPUT",
        requiresApproval: false,
      },
      lastToolInput: { path: "C:\\Windows\\system32\\config" },
      lastToolId: "project.read_file",
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /blocked unauthorized/i);

    // Safe retry with corrected input + checkpoint restore path
    const repairTask = await createEmptyTask({ projectId: project.id, userRequest: "repair", mode: "normal" });
    repairTask.selfCorrection = emptySelfCorrectionState();
    const okPlan = planCorrection({
      failure: inputFail!,
      analysis: rca,
      lastInput: { path: "ok.txt" },
    });
    const applied = await applyControlledCorrection({
      task: repairTask,
      failure: inputFail!,
      plan: { ...okPlan, requiresApproval: false },
      lastToolInput: { path: "ok.txt" },
      lastToolId: "project.read_file",
    });
    assert.equal(applied.ok, true);
    assert.ok(repairTask.selfCorrection?.beforeSnapshotId);

    await writeProjectFile(project.id, "ok.txt", "mutated\n");
    const restored = await restorePreChange(repairTask);
    assert.equal(restored.ok, true);
    const files = await listProjectFiles(project.id);
    assert.equal(files.find((f) => f.path === "ok.txt")?.contents, "alive\n");

    const regression = await runRegressionChecks(repairTask);
    assert.equal(regression.ok, true);

    // Stop on repeat fail
    repairTask.maxSameErrorRepairs = 1;
    repairTask.sameErrorStreak = 2;
    repairTask.lastErrorFingerprint = "same";
    const sameFailure = {
      ...inputFail!,
      message: "same",
    };
    // fingerprintError("same") must match — set via detect path
    const gate = retryControllerAllows({
      task: repairTask,
      failure: { ...sameFailure, message: "identical boom" },
      plan: okPlan,
    });
    // Force same-error by aligning fingerprint
    const { fingerprintError } = await import("../lib/action-platform/coding-agent/context-builder");
    repairTask.lastErrorFingerprint = fingerprintError(sameFailure.message);
    repairTask.sameErrorStreak = repairTask.maxSameErrorRepairs;
    const gate2 = retryControllerAllows({
      task: repairTask,
      failure: sameFailure,
      plan: okPlan,
    });
    assert.equal(gate2.allow, false);
    assert.match(gate2.reason, /same-error/i);
    void gate;

    await finishCorrectionCycle({
      task: repairTask,
      failure: inputFail!,
      plan: okPlan,
      improved: true,
      verificationNote: "regression ok",
    });
    assert.equal(repairTask.selfCorrection?.memory.at(-1)?.referenceOnly, true);
    assert.equal(repairTask.selfCorrection?.memory.at(-1)?.result, "fixed");

    // Dup prevention via harness repeats still works with self-correction wired
    const looping = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "a", name: "project.list_files", arguments: {} }] },
    ]);
    const loopTask = await createEmptyTask({ projectId: project.id, userRequest: "loop", mode: "normal" });
    const loopResult = await runAgentHarness(loopTask, { adapter: looping, maxRounds: 6, maxRepeats: 2 });
    assert.equal(loopResult.phase, "failed");
    assert.match(loopResult.message, /같은 도구|한도/);

    // Evidence-based success: process ok + missing verify is verification failure
    const painted = detectFailure({
      result: failedResult({
        status: "succeeded",
        toolId: "action.verify",
        processOk: true,
        goalOk: true,
        error: null,
        evidenceRefs: [],
      }),
      task: { ...task, verificationResults: { verified: false } },
    });
    assert.equal(painted?.type, "VERIFICATION");

    console.log("studio self-correction ok — Phase 10");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
