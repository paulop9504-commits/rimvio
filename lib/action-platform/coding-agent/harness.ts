/**
 * Studio Agent Harness.
 * The model may choose a tool. Only the existing tool executor runs it.
 * This is a stage on the Studio coding agent, not a second Agent Runtime.
 */
import { buildAgentContext, fingerprintError } from "@/lib/action-platform/coding-agent/context-builder";
import { assessCommand } from "@/lib/action-platform/coding-agent/foundation";
import {
  analyzeGoal,
  decideNextStep,
  emptyReasoningState,
  recordObservation,
} from "@/lib/action-platform/coding-agent/reasoning-loop";
import {
  analyzeRootCause,
  applyControlledCorrection,
  detectFailure,
  emptySelfCorrectionState,
  finishCorrectionCycle,
  planCorrection,
} from "@/lib/action-platform/coding-agent/self-correction";
import { saveHarnessEvidence, appendEvent, loadTask, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import { executeTool, listToolCatalog } from "@/lib/action-platform/coding-agent/tools";
import type {
  AgentLoopStage,
  AgentTask,
  AgentToolName,
  ApprovalRequest,
  HarnessPhaseName,
  HarnessStateSnapshot,
  ToolExecutionResult,
} from "@/lib/action-platform/coding-agent/types";
import type { LLMMessage, LLMToolDefinition } from "@/lib/action-platform/llm/types";
import { studioAgentBrief } from "@/lib/action-platform/studio-memory";
import { newId } from "@/lib/action-platform/store";

export type HarnessPhase = HarnessPhaseName;

export type HarnessEvidence = HarnessStateSnapshot["evidence"][number];

export type HarnessState = HarnessStateSnapshot;

export type HarnessToolCall = {
  id: string;
  name: string;
  arguments: unknown;
};

export type HarnessModelTurn = {
  content: string;
  toolCalls: HarnessToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | "error";
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
};

export type HarnessModelAdapter = {
  id: string;
  /** False when this model cannot call tools. The harness does not pretend it can. */
  supportsTools: boolean;
  complete(input: {
    messages: LLMMessage[];
    tools: LLMToolDefinition[];
    remainingTokens: number;
  }): Promise<HarnessModelTurn>;
};

export type HarnessRunOptions = {
  adapter: HarnessModelAdapter;
  maxRounds?: number;
  tokenBudget?: number;
  deadlineMs?: number;
  modelTimeoutMs?: number;
  maxRepeats?: number;
  /** Project rules and short memory. Loaded when omitted. */
  brief?: string;
};

export type HarnessResult = {
  phase: HarnessPhase;
  message: string;
  rounds: number;
  tokensUsed: number;
  toolCalls: number;
  fedToolResultsToModel: boolean;
};

export type PermissionDecision = {
  allow: boolean;
  needsApproval: boolean;
  reason: string;
};

const AGENT_TOOL_NAMES: AgentToolName[] = [
  "project.inspect",
  "project.search",
  "project.search_code",
  "project.list_files",
  "project.get_file_tree",
  "project.get_project_info",
  "project.read_file",
  "project.read_context",
  "project.write_file",
  "project.apply_patch",
  "file.create",
  "file.patch",
  "code.inspect_diff",
  "code.plan_multi_file",
  "terminal.run",
  "git.status",
  "git.diff",
  "git.log",
  "build.run",
  "typecheck.run",
  "test.run",
  "test.get_results",
  "guideline.check",
  "action.verify",
  "release.prepare",
  "sandbox.start",
  "sandbox.stop",
  "task.update_plan",
  "browser.launch",
  "browser.open",
  "browser.inspect",
  "browser.get_dom",
  "browser.get_screenshot",
  "browser.get_console_errors",
  "browser.click",
  "browser.type",
  "browser.close",
];

const PRIVILEGE_KEYS = new Set([
  "approved",
  "force",
  "skippermission",
  "escalate",
  "allowall",
  "bypass",
  "sudo",
]);

const TERMINAL_ALIAS = new Set(["build", "test", "verify", "typecheck", "lint", "package"]);

export function emptyHarnessState(): HarnessState {
  return {
    phase: "idle",
    goal: "",
    startedAt: null,
    tokensUsed: 0,
    tokenBudget: 32_000,
    rounds: 0,
    maxRounds: 12,
    repeatStreak: 0,
    lastToolKey: null,
    stopReason: null,
    evidence: [],
  };
}

export function stripToolPrivileges(input: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (PRIVILEGE_KEYS.has(key.toLowerCase())) continue;
    next[key] = value;
  }
  return next;
}

export function decideToolPermission(name: string, input: Record<string, unknown>): PermissionDecision {
  const catalog = listToolCatalog();
  const known = catalog.find((tool) => tool.name === name);
  if (!known) return { allow: false, needsApproval: false, reason: `알 수 없는 도구 ${name}` };
  if (!known.shipped) return { allow: false, needsApproval: false, reason: `${name}은 실행할 수 없습니다.` };
  if (name === "file.delete" || name === "git.rollback") {
    return { allow: false, needsApproval: true, reason: `${name}은 사용자 승인이 필요합니다.` };
  }
  if (!AGENT_TOOL_NAMES.includes(name as AgentToolName)) {
    return { allow: false, needsApproval: false, reason: `${name}은 Agent에 열려 있지 않습니다.` };
  }
  if (name === "terminal.run") {
    const command = String(input.command ?? "").trim();
    if (TERMINAL_ALIAS.has(command.toLowerCase())) {
      return { allow: true, needsApproval: false, reason: "허용된 터미널 별칭입니다." };
    }
    const assessed = assessCommand(command);
    if (assessed.decision === "block") return { allow: false, needsApproval: false, reason: assessed.reason };
    if (assessed.decision === "approve") return { allow: false, needsApproval: true, reason: assessed.reason };
    return { allow: true, needsApproval: false, reason: assessed.reason };
  }
  return { allow: true, needsApproval: false, reason: "프로젝트 도구입니다." };
}

export function alignHarnessWithTask(task: AgentTask): void {
  if (!task.harness) return;
  if (task.status === "completed") task.harness.phase = "completed";
  else if (task.status === "cancelled") task.harness.phase = "cancelled";
  else if (task.status === "waiting_approval") task.harness.phase = "awaiting_approval";
  else if (task.status === "failed") task.harness.phase = "failed";
  task.harnessPhase = task.harness.phase;
}

function agentToolDefinitions(): LLMToolDefinition[] {
  const catalog = listToolCatalog().filter((tool) => tool.shipped && AGENT_TOOL_NAMES.includes(tool.name));
  return catalog.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        contents: { type: "string" },
        find: { type: "string" },
        replace: { type: "string" },
        query: { type: "string" },
        url: { type: "string" },
        selector: { type: "string" },
        text: { type: "string" },
        value: { type: "string" },
        sessionId: { type: "string" },
        steps: { type: "array" },
        command: { type: "string" },
      },
      additionalProperties: true,
    },
  }));
}

function redact(text: string): string {
  return text.replace(/((?:KEY|TOKEN|SECRET|PASSWORD|API_KEY)\s*[=:]\s*)\S+/gi, "$1[redacted]");
}

function clip(text: string, max: number): string {
  const clean = redact(text);
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function stageFor(phase: HarnessPhase): AgentLoopStage {
  switch (phase) {
    case "planning":
      return "plan";
    case "retrieving_context":
      return "observe";
    case "executing_tool":
      return "execute";
    case "observing":
      return "observe_result";
    case "evaluating":
      return "analyze";
    case "recovering":
      return "repair";
    case "completed":
      return "complete";
    default:
      return "act";
  }
}

function coerceArguments(raw: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ok: true, value: raw as Record<string, unknown> };
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ok: true, value: parsed as Record<string, unknown> };
      }
    } catch {
      return { ok: false, error: "도구 인자를 해석하지 못했습니다." };
    }
  }
  return { ok: false, error: "도구 인자가 객체가 아닙니다." };
}

function toolKey(name: string, input: Record<string, unknown>): string {
  const keys = Object.keys(input).sort();
  const stable = keys.map((key) => `${key}:${JSON.stringify(input[key])}`).join("|");
  return `${name}|${stable}`;
}

export function composeStudioLoopMessages(input: {
  mode: string;
  projectId: string;
  request: string;
  summary: string;
  files: string;
  related: string;
  adapterId: string;
  brief: string;
}): LLMMessage[] {
  const rules = input.brief.trim() ? `프로젝트 규칙과 기억:\n${input.brief.trim()}` : "";
  return [
    {
      role: "system",
      content: [
        "You are Rimvio Studio coding agent.",
        "Choose tools. The Rimvio tool executor runs them. You cannot approve or bypass permission.",
        "Do not send approved, force, or skipPermission fields.",
        "Use tool results before you claim a file, test, or command succeeded.",
        "When a change spans files, read the related files, patch only the lines that must change, keep imports valid, and do not install a package without approval.",
        "Follow user project rules. When a user rule disagrees with a detected rule, keep the user rule and do not change project policy.",
        "A remembered path marked as missing is not a current file.",
        `Mode: ${input.mode}`,
        `Project: ${input.projectId}`,
        `Adapter: ${input.adapterId}`,
        rules,
      ]
        .filter(Boolean)
        .join("\n"),
    },
    {
      role: "user",
      content: [`Request: ${input.request}`, `Context: ${input.summary}`, `Files: ${input.files}`, rules, input.related ? `Related:\n${input.related}` : ""]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}

function trimMessages(messages: LLMMessage[], maxChars: number): LLMMessage[] {
  const system = messages.filter((message) => message.role === "system");
  const rest = messages.filter((message) => message.role !== "system");
  const kept: LLMMessage[] = [];
  let size = 0;
  for (let index = rest.length - 1; index >= 0; index -= 1) {
    const text = JSON.stringify(rest[index]);
    if (kept.length > 0 && size + text.length > maxChars) break;
    kept.unshift(rest[index]);
    size += text.length;
  }
  return [...system, ...kept];
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("모델 응답 시간이 초과되었습니다.")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("모델 호출에 실패했습니다."));
      },
    );
  });
}

export async function runAgentHarness(task: AgentTask, options: HarnessRunOptions): Promise<HarnessResult> {
  const maxRounds = options.maxRounds ?? 12;
  const tokenBudget = options.tokenBudget ?? 32_000;
  const deadlineMs = options.deadlineMs ?? 90_000;
  const modelTimeoutMs = options.modelTimeoutMs ?? 30_000;
  const maxRepeats = options.maxRepeats ?? 3;
  const started = Date.now();
  const state: HarnessState = {
    ...emptyHarnessState(),
    phase: "planning",
    goal: task.userRequest.trim().slice(0, 500),
    startedAt: new Date().toISOString(),
    tokenBudget,
    maxRounds,
  };
  task.harness = state;
  task.harnessPhase = "planning";
  const goalBits = analyzeGoal(task.userRequest);
  task.reasoning = {
    ...emptyReasoningState(task.userRequest),
    analyzedGoal: goalBits.analyzedGoal,
    planSummary: goalBits.planSummary,
    wallClockDeadlineMs: deadlineMs,
  };
  task.selfCorrection = task.selfCorrection ?? emptySelfCorrectionState();
  if (task.status === "queued") task.status = "running";
  let fedToolResultsToModel = false;
  const toolsAtStart = task.toolCalls.length;
  let lastExecution: ToolExecutionResult | null = null;

  const pushEvidence = (phase: HarnessPhase, kind: HarnessEvidence["kind"], summary: string) => {
    state.evidence.push({
      at: new Date().toISOString(),
      phase,
      kind,
      summary: clip(summary, 240),
    });
    if (state.evidence.length > 48) state.evidence.splice(0, state.evidence.length - 48);
  };

  const setPhase = async (phase: HarnessPhase, kind: HarnessEvidence["kind"], summary: string) => {
    state.phase = phase;
    task.harnessPhase = phase;
    task.stage = stageFor(phase);
    state.stopReason = phase === "completed" || phase === "failed" || phase === "cancelled" || phase === "awaiting_approval" ? summary : state.stopReason;
    pushEvidence(phase, kind, summary);
    await appendEvent(task.id, {
      type: "stage",
      stage: task.stage,
      message: summary,
      data: { harnessPhase: phase },
    });
  };

  const result = (phase: HarnessPhase, message: string): HarnessResult => {
    state.phase = phase;
    task.harnessPhase = phase;
    task.message = message;
    state.stopReason = message;
    return {
      phase,
      message,
      rounds: state.rounds,
      tokensUsed: state.tokensUsed,
      toolCalls: task.toolCalls.length - toolsAtStart,
      fedToolResultsToModel,
    };
  };

  const halted = async (): Promise<HarnessResult | null> => {
    const fresh = await loadTask(task.id);
    if (!fresh) return result("failed", "작업을 찾지 못했습니다.");
    if (fresh.status !== "cancelled" && fresh.status !== "paused" && fresh.status !== "waiting_approval") return null;
    task.status = fresh.status;
    task.cancelledAt = fresh.cancelledAt;
    task.pausedAt = fresh.pausedAt;
    task.message = fresh.message || task.message;
    if (fresh.status === "cancelled") {
      pushEvidence("cancelled", "evaluate", "사용자 중단");
      return result("cancelled", "사용자 중단");
    }
    if (fresh.status === "waiting_approval") {
      pushEvidence("awaiting_approval", "permission", task.message || "승인을 기다립니다.");
      return result("awaiting_approval", task.message || "승인을 기다립니다.");
    }
    pushEvidence(state.phase, "evaluate", "일시 중지");
    return result(state.phase, "일시 중지");
  };

  try {
    await setPhase("planning", "understand", state.goal || "요청을 확인합니다.");
    pushEvidence("planning", "plan", task.reasoning?.planSummary || "plan");
    const stopped = await halted();
    if (stopped) return stopped;

    await setPhase("retrieving_context", "context", "프로젝트 맥락을 읽습니다.");
    const context = await buildAgentContext(task);
    const fileList = context.index.files.map((file) => file.path).slice(0, 40).join(", ") || "(empty)";
    const related = context.relatedFiles
      .slice(0, 4)
      .map((file) => `## ${file.path}\n${file.contents.slice(0, 600)}`)
      .join("\n")
      .slice(0, 6_000);
    pushEvidence("retrieving_context", "context", context.summary);
    task.observations.push(`harness:${context.summary}`);
    let brief = options.brief ?? "";
    if (options.brief === undefined) {
      try {
        brief = await studioAgentBrief(task.projectId);
      } catch {
        brief = "";
      }
    }
    if (brief && !task.observations.includes(brief)) task.observations.push(brief);

    if (!options.adapter.supportsTools) {
      await setPhase("failed", "error", "이 모델은 도구 호출을 지원하지 않습니다.");
      return result("failed", "이 모델은 도구 호출을 지원하지 않습니다. 도구 호출이 되는 모델을 선택하세요.");
    }

    await setPhase("planning", "plan", "도구를 선택해 요청을 수행합니다.");
    const messages: LLMMessage[] = composeStudioLoopMessages({
      mode: task.mode,
      projectId: task.projectId,
      request: state.goal,
      summary: context.summary,
      files: fileList,
      related,
      adapterId: options.adapter.id,
      brief,
    });

    const tools = agentToolDefinitions();
    let modelFailures = 0;

    while (state.rounds < maxRounds) {
      if (Date.now() - started > deadlineMs) {
        await setPhase("failed", "error", "실행 시간이 제한을 넘었습니다.");
        return result("failed", "실행 시간이 제한을 넘었습니다.");
      }
      if (state.tokensUsed >= tokenBudget) {
        await setPhase("failed", "error", "토큰 한도에 도달했습니다.");
        return result("failed", "토큰 한도에 도달했습니다.");
      }
      const pause = await halted();
      if (pause) return pause;

      state.rounds += 1;
      task.iteration += 1;
      if (task.iteration > task.maxIterations) {
        await setPhase("failed", "error", `반복 한도 ${task.maxIterations}`);
        return result("failed", `반복 한도 ${task.maxIterations}`);
      }

      await setPhase("planning", "plan", `모델 호출 ${state.rounds}`);
      let turn: HarnessModelTurn;
      try {
        turn = await withTimeout(
          options.adapter.complete({
            messages: trimMessages(messages, 12_000),
            tools,
            remainingTokens: Math.max(0, tokenBudget - state.tokensUsed),
          }),
          modelTimeoutMs,
        );
        modelFailures = 0;
      } catch (error) {
        modelFailures += 1;
        const message = error instanceof Error ? error.message : "모델 호출에 실패했습니다.";
        await setPhase("recovering", "error", message);
        task.errorHistory.push({
          at: new Date().toISOString(),
          stage: task.stage,
          fingerprint: fingerprintError(message),
          message,
        });
        if (modelFailures >= 2) {
          await setPhase("failed", "error", message);
          return result("failed", message);
        }
        continue;
      }

      const usage = turn.usage?.totalTokens ?? Math.ceil(`${turn.content}${JSON.stringify(turn.toolCalls)}`.length / 4);
      state.tokensUsed += Math.max(0, usage);
      messages.push({
        role: "assistant",
        content: turn.content,
        toolCalls: turn.toolCalls.map((call) => ({
          id: call.id,
          name: call.name,
          arguments: call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments)
            ? (call.arguments as Record<string, unknown>)
            : { raw: call.arguments },
        })),
      });

      if (turn.finishReason === "error" && turn.toolCalls.length === 0) {
        modelFailures += 1;
        await setPhase("recovering", "error", turn.content || "모델이 오류를 반환했습니다.");
        if (modelFailures >= 2) {
          await setPhase("failed", "error", turn.content || "모델이 오류를 반환했습니다.");
          return result("failed", turn.content || "모델이 오류를 반환했습니다.");
        }
        continue;
      }

      if (turn.toolCalls.length === 0) {
        const message = turn.content || "모델이 더 이상 도구를 선택하지 않았습니다.";
        await setPhase("evaluating", "evaluate", message);
        const decision = decideNextStep({
          task,
          lastResult: lastExecution,
          pendingApproval: false,
          cancelled: task.status === "cancelled",
          paused: task.status === "paused",
          wallClockExceeded: Date.now() - started > deadlineMs,
          iterationCapExceeded: task.iteration > task.maxIterations,
          duplicateBlocked: false,
          sameErrorExceeded: task.sameErrorStreak > task.maxSameErrorRepairs,
          modelSaidStop: true,
          verifiedComplete: Boolean(task.verificationResults?.verified && task.guideline?.passed),
        });
        if (task.reasoning) {
          task.reasoning.lastDecision = decision.decision;
          task.reasoning.lastDecisionReason = decision.reason;
        }
        if (decision.decision === "CONTINUE" || decision.decision === "RECOVER" || decision.decision === "RETRY") {
          pushEvidence("evaluating", "evaluate", decision.reason);
          messages.push({
            role: "user",
            content: `Continue: ${decision.reason}. Do not claim success without tool evidence.`,
          });
          continue;
        }
        if (decision.decision === "FAIL") {
          await setPhase("failed", "error", decision.reason);
          return result("failed", decision.reason);
        }
        await setPhase("completed", "evaluate", decision.reason || message);
        return result("completed", decision.reason || message);
      }

      for (const call of turn.toolCalls) {
        const deadline = await halted();
        if (deadline) return deadline;
        if (Date.now() - started > deadlineMs) {
          await setPhase("failed", "error", "실행 시간이 제한을 넘었습니다.");
          return result("failed", "실행 시간이 제한을 넘었습니다.");
        }

        const parsed = coerceArguments(call.arguments);
        if (!parsed.ok) {
          fedToolResultsToModel = true;
          messages.push({
            role: "tool",
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({ ok: false, message: parsed.error }),
          });
          await setPhase("observing", "observe", parsed.error);
          continue;
        }
        const input = stripToolPrivileges(parsed.value);
        let decision = decideToolPermission(call.name, input);
        let humanApproved = false;
        const gateKey = toolKey(call.name, input);
        if (!decision.allow && decision.needsApproval) {
          // Only a human-resolved request for this exact call can lift the gate (never a model-supplied flag).
          const granted = task.approvalRequests.find(
            (item) => item.tool === call.name && item.toolKey === gateKey && item.status === "approved" && !item.consumed,
          );
          const refused = task.approvalRequests.find(
            (item) => item.tool === call.name && item.toolKey === gateKey && item.status === "rejected",
          );
          if (granted) {
            granted.consumed = true;
            humanApproved = true;
            decision = { allow: true, needsApproval: false, reason: "사용자가 승인한 호출입니다." };
          } else if (refused) {
            decision = { allow: false, needsApproval: false, reason: `사용자가 ${call.name} 실행을 거부했습니다.` };
          }
        }
        if (!decision.allow) {
          await setPhase("evaluating", "permission", decision.reason);
          if (decision.needsApproval) {
            const approval: ApprovalRequest = {
              id: newId("apr"),
              kind: call.name === "file.delete" ? "delete_file" : call.name === "terminal.run" ? "terminal" : "destructive",
              message: decision.reason,
              status: "pending",
              createdAt: new Date().toISOString(),
              tool: call.name,
              toolKey: gateKey,
              input,
            };
            task.approvalRequests.push(approval);
            task.status = "waiting_approval";
            fedToolResultsToModel = true;
            messages.push({
              role: "tool",
              toolCallId: call.id,
              name: call.name,
              content: JSON.stringify({ ok: false, message: decision.reason, approvalId: approval.id }),
            });
            await appendEvent(task.id, {
              type: "approval_required",
              message: decision.reason,
              data: { approvalId: approval.id, tool: call.name },
            });
            await setPhase("awaiting_approval", "permission", decision.reason);
            return result("awaiting_approval", decision.reason);
          }
          fedToolResultsToModel = true;
          messages.push({
            role: "tool",
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({ ok: false, message: decision.reason }),
          });
          await setPhase("observing", "observe", decision.reason);
          continue;
        }

        const key = toolKey(call.name, input);
        state.repeatStreak = key === state.lastToolKey ? state.repeatStreak + 1 : 1;
        state.lastToolKey = key;
        if (state.repeatStreak > maxRepeats) {
          await setPhase("failed", "error", "같은 도구 호출이 반복되어 멈췄습니다.");
          return result("failed", "같은 도구 호출이 반복되어 멈췄습니다.");
        }

        await setPhase("executing_tool", "tool", call.name);
        if (task.reasoning) {
          task.reasoning.selectedTools = [...new Set([...(task.reasoning.selectedTools ?? []), call.name])];
          task.reasoning.iteration = state.rounds;
        }
        const executed = await executeTool(task, call.name as AgentToolName, input, { humanApproved });
        lastExecution = task.toolExecutions?.[task.toolExecutions.length - 1] ?? null;
        const payload = clip(JSON.stringify({ ok: executed.ok, message: executed.message, output: executed.output }), 8_000);
        fedToolResultsToModel = true;
        messages.push({
          role: "tool",
          toolCallId: call.id,
          name: call.name,
          content: payload,
        });
        await setPhase("observing", "observe", `${call.name}: ${executed.message}`);
        if (task.reasoning) recordObservation(task.reasoning, `${call.name}: ${executed.message}`);

        // Phase 10 — detect failure from observed result (never skip observation).
        if (lastExecution && lastExecution.status !== "succeeded") {
          const failure = detectFailure({ result: lastExecution, task });
          if (failure) {
            const analysis = analyzeRootCause({ failure, task, logs: [executed.message] });
            const plan = planCorrection({ failure, analysis, lastInput: input });
            task.selfCorrection = {
              ...(task.selfCorrection ?? emptySelfCorrectionState()),
              lastFailure: failure,
              lastAnalysis: analysis,
              lastPlan: plan,
              active: true,
            };
            await setPhase("recovering", "error", `${failure.type}: ${failure.message}`);
            const correction = await applyControlledCorrection({
              task,
              failure,
              plan,
              lastToolInput: input,
              lastToolId: call.name,
            });
            if (correction.requestApproval) {
              const approval: ApprovalRequest = {
                id: newId("apr"),
                kind: "destructive",
                message: correction.message,
                status: "pending",
                createdAt: new Date().toISOString(),
              };
              task.approvalRequests.push(approval);
              task.status = "waiting_approval";
              if (task.reasoning) {
                task.reasoning.lastDecision = "REQUEST_APPROVAL";
                task.reasoning.lastDecisionReason = correction.message;
              }
              await setPhase("awaiting_approval", "permission", correction.message);
              return result("awaiting_approval", correction.message);
            }
            if (correction.stop) {
              await finishCorrectionCycle({
                task,
                failure,
                plan,
                improved: false,
                verificationNote: correction.message,
              });
              if (task.reasoning) {
                task.reasoning.lastDecision = "FAIL";
                task.reasoning.lastDecisionReason = correction.message;
              }
              await setPhase("failed", "error", correction.message);
              return result("failed", correction.message);
            }
            if (correction.nextInput && call.name) {
              const retried = await executeTool(task, call.name as AgentToolName, correction.nextInput);
              lastExecution = task.toolExecutions?.[task.toolExecutions.length - 1] ?? null;
              fedToolResultsToModel = true;
              messages.push({
                role: "tool",
                toolCallId: `${call.id}-retry`,
                name: call.name,
                content: clip(JSON.stringify({ ok: retried.ok, message: retried.message, output: retried.output, retried: true }), 8_000),
              });
              await setPhase("observing", "observe", `retry ${call.name}: ${retried.message}`);
              await finishCorrectionCycle({
                task,
                failure,
                plan,
                improved: retried.ok,
                verificationNote: retried.message,
              });
              if (!retried.ok) {
                const fingerprint = fingerprintError(retried.message);
                if (task.lastErrorFingerprint === fingerprint) task.sameErrorStreak += 1;
                else {
                  task.lastErrorFingerprint = fingerprint;
                  task.sameErrorStreak = 1;
                }
              }
            }
          }
        }

        if (task.status === "waiting_approval" || task.status === "cancelled") {
          const phase = task.status === "cancelled" ? "cancelled" : "awaiting_approval";
          await setPhase(phase, "permission", task.message || executed.message);
          return result(phase, task.message || executed.message);
        }
      }

      await setPhase("evaluating", "evaluate", "도구 결과를 반영해 다음 행동을 고릅니다.");
      const decision = decideNextStep({
        task,
        lastResult: lastExecution,
        pendingApproval: task.status === "waiting_approval",
        cancelled: task.status === "cancelled",
        paused: task.status === "paused",
        wallClockExceeded: Date.now() - started > deadlineMs,
        iterationCapExceeded: task.iteration > task.maxIterations,
        duplicateBlocked: state.repeatStreak > maxRepeats,
        sameErrorExceeded: task.sameErrorStreak > task.maxSameErrorRepairs,
        modelSaidStop: false,
        verifiedComplete: Boolean(task.verificationResults?.verified && task.guideline?.passed),
      });
      if (task.reasoning) {
        task.reasoning.lastDecision = decision.decision;
        task.reasoning.lastDecisionReason = decision.reason;
      }
      if (decision.decision === "FAIL") {
        await setPhase("failed", "error", decision.reason);
        return result("failed", decision.reason);
      }
      if (decision.decision === "REQUEST_APPROVAL") {
        await setPhase("awaiting_approval", "permission", decision.reason);
        return result("awaiting_approval", decision.reason);
      }
      if (decision.decision === "COMPLETE") {
        await setPhase("completed", "evaluate", decision.reason);
        return result("completed", decision.reason);
      }
      if (state.tokensUsed >= tokenBudget) {
        await setPhase("failed", "error", "토큰 한도에 도달했습니다.");
        return result("failed", "토큰 한도에 도달했습니다.");
      }
    }

    await setPhase("failed", "error", `반복 한도 ${maxRounds}`);
    return result("failed", `반복 한도 ${maxRounds}`);
  } finally {
    task.harness = state;
    task.harnessPhase = state.phase;
    await saveHarnessEvidence(task.id, {
      phase: state.phase,
      goal: state.goal,
      rounds: state.rounds,
      tokensUsed: state.tokensUsed,
      tokenBudget: state.tokenBudget,
      stopReason: state.stopReason,
      fedToolResultsToModel,
      evidence: state.evidence,
    });
    await saveTask(task);
  }
}
