import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createGatewayHarnessAdapter } from "../lib/action-platform/coding-agent/llm-loop";
import { cancelTask, resolveApprovalDecision } from "../lib/action-platform/coding-agent/orchestrator";
import {
  decideToolPermission,
  runAgentHarness,
  stripToolPrivileges,
  type HarnessModelAdapter,
  type HarnessModelTurn,
} from "../lib/action-platform/coding-agent/harness";
import { decideNextStep } from "../lib/action-platform/coding-agent/reasoning-loop";
import { executeTool, listRegisteredToolSpecs } from "../lib/action-platform/coding-agent/tools";
import { validateToolInput, buildToolCallingSpec } from "../lib/action-platform/coding-agent/tool-spec";
import { createEmptyTask, loadTask, saveTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";
import { platformRoot } from "../lib/action-platform/store";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function scripted(turns: HarnessModelTurn[]): HarnessModelAdapter & { calls: number; seen: string[] } {
  const state = { calls: 0, seen: [] as string[] };
  return {
    id: "test-adapter",
    supportsTools: true,
    get calls() {
      return state.calls;
    },
    get seen() {
      return state.seen;
    },
    async complete({ messages }) {
      state.calls += 1;
      state.seen.push(messages.filter((message) => message.role === "tool").map((message) => message.content).join("\n"));
      const turn = turns[Math.min(state.calls - 1, turns.length - 1)];
      if (!turn) return { content: "", toolCalls: [], finishReason: "stop" };
      return turn;
    },
  };
}

async function main(): Promise<void> {
  assert.equal(stripToolPrivileges({ path: "a.txt", approved: true, force: true }).approved, undefined);
  assert.equal(decideToolPermission("file.delete", { path: "a.txt", approved: true }).needsApproval, true);
  assert.equal(decideToolPermission("terminal.run", { command: "rm -rf /" }).allow, false);
  assert.equal(decideToolPermission("terminal.run", { command: "rm -rf /" }).needsApproval, false);
  assert.equal(decideToolPermission("terminal.run", { command: "echo hello" }).needsApproval, true);
  assert.equal(decideToolPermission("terminal.run", { command: "node -e \"console.log(1)\"" }).allow, true);
  assert.match(decideToolPermission("no.such", {}).reason, /알 수 없는 도구/);

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-harness-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const capability = await createEmptyTask({ projectId: "capability", userRequest: "모델 능력", mode: "normal" });
    capability.selectedProvider = "openai";
    capability.selectedModel = "not-a-registered-model";
    assert.equal(createGatewayHarnessAdapter(capability).supportsTools, false);
    capability.selectedModel = "gpt-4.1-mini";
    assert.equal(createGatewayHarnessAdapter(capability).supportsTools, true);
    assert.equal(createGatewayHarnessAdapter(capability).id, "openai/gpt-4.1-mini");

    const project = await createProject("harness");
    await writeProjectFile(project.id, "note.txt", "HARNESS_NOTE_42\n");

    const readTurn: HarnessModelTurn = {
      content: "",
      finishReason: "tool_calls",
      toolCalls: [{ id: "read", name: "project.read_file", arguments: "{\"path\":\"note.txt\",\"approved\":true}" }],
    };
    const reader = scripted([
      readTurn,
      { content: "노트를 확인했습니다.", toolCalls: [], finishReason: "stop" },
    ]);
    const readTask = await createEmptyTask({ projectId: project.id, userRequest: "note.txt를 읽고 알려줘", mode: "normal" });
    const readResult = await runAgentHarness(readTask, { adapter: reader, maxRounds: 4 });
    assert.equal(readResult.phase, "completed", readResult.message);
    assert.equal(readResult.fedToolResultsToModel, true);
    assert.match(reader.seen[1] ?? "", /HARNESS_NOTE_42/);
    assert.equal(readTask.toolCalls[0]?.name, "project.read_file");
    assert.equal(readTask.toolCalls[0]?.input.approved, undefined);
    assert.equal(readTask.toolCalls[0]?.ok, true);
    const evidence = JSON.parse(
      await readFile(path.join(platformRoot(), "agent-tasks", readTask.id, "harness-evidence.json"), "utf8"),
    ) as { evidence: Array<{ kind: string; phase: string }> };
    const kinds = evidence.evidence.map((item) => item.kind);
    assert.ok(kinds.includes("understand"));
    assert.ok(kinds.includes("context"));
    assert.ok(kinds.includes("tool"));
    assert.ok(kinds.includes("observe"));

    const sequence = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [
          { id: "list", name: "project.list_files", arguments: {} },
          { id: "read2", name: "project.read_file", arguments: { path: "note.txt" } },
        ],
      },
      { content: "둘 다 봤습니다.", toolCalls: [], finishReason: "stop" },
    ]);
    const sequenceTask = await createEmptyTask({ projectId: project.id, userRequest: "파일 목록과 note.txt", mode: "normal" });
    const sequenceResult = await runAgentHarness(sequenceTask, { adapter: sequence, maxRounds: 4 });
    assert.equal(sequenceResult.phase, "completed");
    assert.deepEqual(
      sequenceTask.toolCalls.map((call) => call.name),
      ["project.list_files", "project.read_file"],
    );
    assert.match(sequence.seen[1] ?? "", /note\.txt/);
    assert.match(sequence.seen[1] ?? "", /HARNESS_NOTE_42/);

    const approval = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{ id: "del", name: "file.delete", arguments: { path: "note.txt", approved: true } }],
      },
    ]);
    const approvalTask = await createEmptyTask({ projectId: project.id, userRequest: "note.txt 삭제", mode: "normal" });
    const approvalResult = await runAgentHarness(approvalTask, { adapter: approval, maxRounds: 3 });
    assert.equal(approvalResult.phase, "awaiting_approval");
    assert.equal(approvalTask.status, "waiting_approval");
    assert.equal(approvalTask.approvalRequests[0]?.status, "pending");
    assert.equal(approvalTask.toolCalls.some((call) => call.name === "file.delete"), false);
    const still = await listProjectFiles(project.id);
    assert.equal(still.some((file) => file.path === "note.txt"), true);

    // Human approval lifecycle: bound to the exact call, single use, never self-granted.
    const pendingApproval = approvalTask.approvalRequests[0]!;
    assert.equal(pendingApproval.tool, "file.delete");
    assert.deepEqual(pendingApproval.input, { path: "note.txt" });
    await saveTask(approvalTask);
    await resolveApprovalDecision({ taskId: approvalTask.id, approvalId: pendingApproval.id, decision: "approve", by: "tester" });
    await assert.rejects(
      resolveApprovalDecision({ taskId: approvalTask.id, approvalId: pendingApproval.id, decision: "reject" }),
      /already approved/,
    );
    await assert.rejects(
      resolveApprovalDecision({ taskId: approvalTask.id, approvalId: "apr_missing", decision: "approve" }),
      /not found/,
    );
    const approvedTask = (await loadTask(approvalTask.id))!;
    assert.equal(approvedTask.approvalRequests[0]?.status, "approved");
    assert.equal(approvedTask.approvalRequests[0]?.resolvedBy, "tester");
    // A different path must not ride on the approval for note.txt.
    await writeProjectFile(project.id, "other.txt", "KEEP\n");
    approvedTask.status = "queued";
    await saveTask(approvedTask);
    const otherDelete = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "d2", name: "file.delete", arguments: { path: "other.txt" } }] },
    ]);
    const otherResult = await runAgentHarness(approvedTask, { adapter: otherDelete, maxRounds: 3 });
    assert.equal(otherResult.phase, "awaiting_approval");
    assert.equal(approvedTask.approvalRequests.length, 2);
    assert.equal((await listProjectFiles(project.id)).some((file) => file.path === "other.txt"), true);
    // The approved call itself now runs — once.
    approvedTask.status = "queued";
    await saveTask(approvedTask);
    const approvedRun = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "d3", name: "file.delete", arguments: { path: "note.txt" } }] },
      { content: "삭제했습니다.", toolCalls: [], finishReason: "stop" },
    ]);
    const approvedResult = await runAgentHarness(approvedTask, { adapter: approvedRun, maxRounds: 4 });
    assert.equal(approvedResult.phase, "completed", approvedResult.message);
    assert.equal(approvedTask.toolCalls.some((call) => call.name === "file.delete" && call.ok), true);
    assert.equal(approvedTask.approvalRequests[0]?.consumed, true);
    assert.equal((await listProjectFiles(project.id)).some((file) => file.path === "note.txt"), false);
    approvedTask.status = "queued";
    await saveTask(approvedTask);
    const reuse = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "d4", name: "file.delete", arguments: { path: "note.txt" } }] },
    ]);
    const reuseResult = await runAgentHarness(approvedTask, { adapter: reuse, maxRounds: 3 });
    assert.equal(reuseResult.phase, "awaiting_approval", "a consumed approval must not authorize a second run");
    await writeProjectFile(project.id, "note.txt", "HARNESS_NOTE_42\n");

    await writeProjectFile(project.id, "keep.txt", "KEEP_ME\n");
    const rejectTask = await createEmptyTask({ projectId: project.id, userRequest: "keep.txt 삭제", mode: "normal" });
    const rejectScript = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "d5", name: "file.delete", arguments: { path: "keep.txt" } }] },
      { content: "삭제하지 않겠습니다.", toolCalls: [], finishReason: "stop" },
    ]);
    assert.equal((await runAgentHarness(rejectTask, { adapter: rejectScript, maxRounds: 3 })).phase, "awaiting_approval");
    await saveTask(rejectTask);
    await resolveApprovalDecision({ taskId: rejectTask.id, approvalId: rejectTask.approvalRequests[0]!.id, decision: "reject" });
    const rejectedTask = (await loadTask(rejectTask.id))!;
    rejectedTask.status = "queued";
    await saveTask(rejectedTask);
    const afterReject = await runAgentHarness(rejectedTask, {
      adapter: scripted([
        { content: "", finishReason: "tool_calls", toolCalls: [{ id: "d6", name: "file.delete", arguments: { path: "keep.txt" } }] },
        { content: "삭제하지 않겠습니다.", toolCalls: [], finishReason: "stop" },
      ]),
      maxRounds: 4,
    });
    assert.notEqual(afterReject.phase, "awaiting_approval", "a rejected call must not re-ask");
    assert.equal(rejectedTask.approvalRequests.length, 1, "no new approval after a rejection");
    assert.equal(rejectedTask.toolCalls.some((call) => call.name === "file.delete"), false);
    assert.equal((await listProjectFiles(project.id)).some((file) => file.path === "keep.txt"), true);

    const terminal = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{ id: "term", name: "terminal.run", arguments: { command: "echo hello", approved: true } }],
      },
    ]);
    const terminalTask = await createEmptyTask({ projectId: project.id, userRequest: "echo", mode: "normal" });
    const terminalResult = await runAgentHarness(terminalTask, { adapter: terminal, maxRounds: 2 });
    assert.equal(terminalResult.phase, "awaiting_approval");
    assert.equal(terminalTask.toolCalls.some((call) => call.name === "terminal.run"), false);

    const blocked = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{ id: "bad", name: "terminal.run", arguments: { command: "rm -rf /" } }],
      },
    ]);
    const blockedTask = await createEmptyTask({ projectId: project.id, userRequest: "위험한 명령", mode: "normal" });
    const blockedResult = await runAgentHarness(blockedTask, { adapter: blocked, maxRounds: 2 });
    assert.equal(blockedResult.phase, "failed");
    assert.match(blockedResult.message, /반복 한도|위험한 명령/);
    assert.equal(blockedTask.toolCalls.length, 0);
    assert.match(blockedTask.harness?.evidence.map((item) => item.summary).join("\n") ?? "", /위험한 명령/);

    const looping = scripted([
      { content: "", finishReason: "tool_calls", toolCalls: [{ id: "again", name: "project.list_files", arguments: {} }] },
    ]);
    const loopTask = await createEmptyTask({ projectId: project.id, userRequest: "계속 목록", mode: "normal" });
    const loopResult = await runAgentHarness(loopTask, { adapter: looping, maxRounds: 6, maxRepeats: 3 });
    assert.equal(loopResult.phase, "failed");
    assert.match(loopResult.message, /같은 도구/);
    assert.equal(loopTask.toolCalls.length, 3);

    let hangs = 0;
    const slow: HarnessModelAdapter = {
      id: "slow",
      supportsTools: true,
      async complete() {
        hangs += 1;
        return new Promise(() => undefined);
      },
    };
    const slowTask = await createEmptyTask({ projectId: project.id, userRequest: "느린 모델", mode: "normal" });
    const slowResult = await runAgentHarness(slowTask, { adapter: slow, modelTimeoutMs: 30, maxRounds: 4 });
    assert.equal(slowResult.phase, "failed");
    assert.match(slowResult.message, /시간/);
    assert.equal(hangs, 2);
    assert.ok(slowTask.harness?.evidence.some((item) => item.phase === "recovering"));

    let failures = 0;
    const broken: HarnessModelAdapter = {
      id: "broken",
      supportsTools: true,
      async complete() {
        failures += 1;
        throw new Error("provider down");
      },
    };
    const brokenTask = await createEmptyTask({ projectId: project.id, userRequest: "실패", mode: "normal" });
    const brokenResult = await runAgentHarness(brokenTask, { adapter: broken, maxRounds: 4 });
    assert.equal(brokenResult.phase, "failed");
    assert.match(brokenResult.message, /provider down/);
    assert.equal(failures, 2);

    const blind: HarnessModelAdapter = {
      id: "blind",
      supportsTools: false,
      async complete() {
        throw new Error("should not be called");
      },
    };
    const blindTask = await createEmptyTask({ projectId: project.id, userRequest: "도구 없음", mode: "normal" });
    const blindResult = await runAgentHarness(blindTask, { adapter: blind });
    assert.equal(blindResult.phase, "failed");
    assert.match(blindResult.message, /도구 호출을 지원하지 않습니다/);

    const budgetAdapter = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 5_000 },
        toolCalls: [{ id: "once", name: "project.list_files", arguments: {} }],
      },
      { content: "한 번 더", toolCalls: [], finishReason: "stop" },
    ]);
    const budgetTask = await createEmptyTask({ projectId: project.id, userRequest: "예산", mode: "normal" });
    const budgetResult = await runAgentHarness(budgetTask, { adapter: budgetAdapter, tokenBudget: 1_000, maxRounds: 4 });
    assert.equal(budgetResult.phase, "failed");
    assert.match(budgetResult.message, /토큰/);
    assert.equal(budgetAdapter.calls, 1);

    const cancelAdapter: HarnessModelAdapter = {
      id: "cancel",
      supportsTools: true,
      async complete() {
        return {
          content: "",
          finishReason: "tool_calls",
          toolCalls: [{ id: "write", name: "file.create", arguments: { path: "nope.txt", contents: "no" } }],
        };
      },
    };
    const cancelTarget = await createEmptyTask({ projectId: project.id, userRequest: "중단 테스트", mode: "normal" });
    const cancelling: HarnessModelAdapter = {
      id: "cancel",
      supportsTools: true,
      async complete() {
        await cancelTask(cancelTarget.id);
        return cancelAdapter.complete({ messages: [], tools: [], remainingTokens: 100 });
      },
    };
    const cancelResult = await runAgentHarness(cancelTarget, { adapter: cancelling, maxRounds: 3 });
    assert.equal(cancelResult.phase, "cancelled");
    assert.equal(cancelTarget.toolCalls.some((call) => call.name === "file.create"), false);
    const files = await listProjectFiles(project.id);
    assert.equal(files.some((file) => file.path === "nope.txt"), false);

    // Phase 9 — schema validation rejects bad args; unregistered never runs
    const specs = listRegisteredToolSpecs();
    assert.ok(specs.some((spec) => spec.toolId === "project.read_file" && spec.inputSchema.required?.includes("path")));
    const readSpec = buildToolCallingSpec({
      name: "project.read_file",
      description: "Read one project file",
      shipped: true,
    });
    assert.equal(validateToolInput(readSpec.inputSchema, {}).ok, false);
    const badArgs = await createEmptyTask({ projectId: project.id, userRequest: "bad args", mode: "normal" });
    const bad = await executeTool(badArgs, "project.read_file", {});
    assert.equal(bad.ok, false);
    assert.match(bad.message, /bad args|missing required/i);
    assert.equal(badArgs.toolExecutions?.at(-1)?.status, "rejected_schema");
    const ghost = await executeTool(badArgs, "not.a.real.tool" as never, {});
    assert.equal(ghost.ok, false);
    assert.match(ghost.message, /unregistered/);
    assert.equal(badArgs.toolExecutions?.at(-1)?.status, "rejected_unregistered");

    // Result-driven next tool + evidence-linked standardized result
    const driven = scripted([
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{ id: "list", name: "project.list_files", arguments: {} }],
      },
      {
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{ id: "read3", name: "project.read_file", arguments: { path: "note.txt" } }],
      },
      { content: "목록을 보고 note를 읽었습니다.", toolCalls: [], finishReason: "stop" },
    ]);
    const drivenTask = await createEmptyTask({ projectId: project.id, userRequest: "목록 보고 note 읽어", mode: "normal" });
    const drivenResult = await runAgentHarness(drivenTask, { adapter: driven, maxRounds: 6 });
    assert.equal(drivenResult.phase, "completed");
    assert.ok(drivenTask.reasoning?.lastDecision === "COMPLETE" || drivenTask.reasoning?.lastDecision === "CONTINUE");
    assert.ok((drivenTask.toolExecutions?.length ?? 0) >= 2);
    assert.ok(drivenTask.toolExecutions?.every((row) => row.observed && row.executionId && row.startedAt && row.completedAt));
    assert.match(driven.seen.join("\n"), /note\.txt/);

    // Fail + analyze decision path
    const failTask = await createEmptyTask({ projectId: project.id, userRequest: "fail", mode: "normal" });
    failTask.maxSameErrorRepairs = 1;
    failTask.sameErrorStreak = 2;
    failTask.lastErrorFingerprint = "x";
    const decision = decideNextStep({
      task: failTask,
      lastResult: {
        executionId: "e1",
        toolId: "project.read_file",
        status: "failed",
        inputSummary: "path=missing",
        output: {},
        error: "missing",
        evidenceRefs: [],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 1,
        observed: true,
      },
      pendingApproval: false,
      cancelled: false,
      paused: false,
      wallClockExceeded: false,
      iterationCapExceeded: false,
      duplicateBlocked: false,
      sameErrorExceeded: true,
      modelSaidStop: false,
      verifiedComplete: false,
    });
    assert.equal(decision.decision, "FAIL");

    // Paint live path still present (Phase 2.2) — do not claim live unless env set
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const paintSrc = readFileSync(path.join(repoRoot, "lib/action-platform/windows-ui-interact.ts"), "utf8");
    assert.match(paintSrc, /interactDrawInPaint/);
    const paintTest = readFileSync(path.join(repoRoot, "scripts/test-agent-phase22-windows-paint-real.ts"), "utf8");
    assert.match(paintTest, /RIMVIO_PAINT_UI_SMOKE|completedForReal|verifyPaintBmpArtifact/);

    console.log("studio harness ok — Phase 9 tool calling + reasoning loop");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
