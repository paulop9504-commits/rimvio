import { gatewayWithFallback } from "@/lib/action-platform/llm/gateway";
import { resolveTaskModelSelection } from "@/lib/action-platform/llm/router";
import type { LLMMessage, LLMProviderId, LLMToolDefinition, ModelSelectionMode } from "@/lib/action-platform/llm/types";
import { buildAgentContext } from "@/lib/action-platform/coding-agent/context-builder";
import { executeTool, listToolCatalog } from "@/lib/action-platform/coding-agent/tools";
import { appendEvent, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import type { AgentTask, AgentToolName } from "@/lib/action-platform/coding-agent/types";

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

function toolDefinitions(): LLMToolDefinition[] {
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

function systemPrompt(task: AgentTask): string {
  return [
    "You are Rimvio Studio coding agent.",
    "Use tools to inspect, edit, build, test, verify, and optionally browser-check.",
    "Never claim tests/browser/verification succeeded unless a tool result says so.",
    "For Rimvio Guide Mode Actions: create action.json + handler.ts + README.md + test.json, pass guideline and action.verify, then release.prepare.",
    "Fixture/sample data is allowed when live APIs are not approved — label it clearly.",
    `Mode: ${task.mode}`,
    `Project: ${task.projectId}`,
  ].join("\n");
}

export async function applyModelSelection(
  task: AgentTask,
  input: {
    modelMode?: ModelSelectionMode;
    provider?: LLMProviderId | null;
    model?: string | null;
  },
): Promise<void> {
  const selection = await resolveTaskModelSelection({
    mode: input.modelMode ?? task.modelMode ?? "auto",
    provider: input.provider ?? task.selectedProvider,
    model: input.model ?? task.selectedModel,
    utterance: task.userRequest,
    agentMode: task.mode,
    requiresToolCalling: true,
  });
  task.modelMode = selection.mode;
  task.selectedProvider = selection.provider;
  task.selectedModel = selection.model;
  task.modelSelectionReason = selection.reason;
  await appendEvent(task.id, {
    type: "log",
    message: selection.reason,
    data: {
      provider: selection.provider,
      model: selection.model,
      warning: selection.warning,
    },
  });
  await saveTask(task);
}

export async function runLlmToolLoop(task: AgentTask, maxRounds = 12): Promise<{ ok: boolean; message: string }> {
  if (!task.selectedProvider || !task.selectedModel) {
    return { ok: false, message: "No LLM provider/model selected. Configure API keys or pick a model." };
  }

  const context = await buildAgentContext(task);
  const messages: LLMMessage[] = [
    { role: "system", content: systemPrompt(task) },
    {
      role: "user",
      content: [
        `Request: ${task.userRequest}`,
        `Context: ${context.summary}`,
        `Files: ${context.index.files.map((f) => f.path).join(", ") || "(empty)"}`,
        "Execute the coding loop with tools until verification passes or you must stop with a clear failure.",
      ].join("\n"),
    },
  ];

  const tools = toolDefinitions();
  let rounds = 0;
  while (rounds < maxRounds) {
    rounds += 1;
    task.iteration += 1;
    if (task.iteration > task.maxIterations) {
      return { ok: false, message: `iteration cap ${task.maxIterations}` };
    }

    const { response, used, fellBack } = await gatewayWithFallback(
      { provider: task.selectedProvider, model: task.selectedModel },
      {
        model: task.selectedModel,
        messages,
        tools,
        toolChoice: "auto",
        temperature: 0.1,
        maxTokens: 4096,
      },
      { allowFallback: task.modelMode === "auto" },
    );

    if (fellBack) {
      task.selectedProvider = used.provider;
      task.selectedModel = used.model;
      task.modelSelectionReason = `Fallback → ${used.provider}/${used.model}`;
      await appendEvent(task.id, { type: "log", message: task.modelSelectionReason });
    }

    task.llmUsed = true;
    messages.push({
      role: "assistant",
      content: response.content,
      toolCalls: response.toolCalls,
    });

    await appendEvent(task.id, {
      type: "observation",
      message: response.content.slice(0, 400) || `tool_calls=${response.toolCalls.length}`,
      data: { finishReason: response.finishReason, usage: response.usage },
    });

    if (!response.toolCalls.length) {
      await saveTask(task);
      return {
        ok: Boolean(task.verificationResults?.verified && task.guideline?.passed),
        message: response.content || "LLM finished without tool calls",
      };
    }

    for (const call of response.toolCalls) {
      const name = call.name as AgentToolName;
      const result = await executeTool(task, name, call.arguments);
      messages.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ ok: result.ok, message: result.message, output: result.output }).slice(0, 12_000),
      });
    }
    await saveTask(task);

    if (task.verificationResults?.verified === true && task.guideline?.passed === true && task.releaseId) {
      return { ok: true, message: "LLM tool loop completed with verified release" };
    }
  }

  return { ok: false, message: `LLM tool loop reached ${maxRounds} rounds without verification` };
}
