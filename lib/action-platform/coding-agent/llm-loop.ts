import { gatewayWithFallback } from "@/lib/action-platform/llm/gateway";
import { getRegistryModel } from "@/lib/action-platform/llm/registry";
import { resolveTaskModelSelection } from "@/lib/action-platform/llm/router";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm/types";
import { composeStudioLoopMessages, runAgentHarness, type HarnessModelAdapter } from "@/lib/action-platform/coding-agent/harness";
import { appendEvent, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import type { AgentTask } from "@/lib/action-platform/coding-agent/types";
import { studioAgentBrief } from "@/lib/action-platform/studio-memory";

export { composeStudioLoopMessages };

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

/** Provider differences stay in the gateway. The harness only sees one adapter. */
export function createGatewayHarnessAdapter(task: AgentTask): HarnessModelAdapter {
  const selected = task.selectedModel ? getRegistryModel(task.selectedModel) : undefined;
  return {
    id: `${task.selectedProvider ?? "none"}/${task.selectedModel ?? "none"}`,
    supportsTools: Boolean(selected?.capabilities.toolCalling),
    async complete({ messages, tools }) {
      if (!task.selectedProvider || !task.selectedModel) {
        throw new Error("모델이 선택되지 않았습니다.");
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
        const next = getRegistryModel(used.model);
        if (next && !next.capabilities.toolCalling) {
          throw new Error(`${used.model}은 도구 호출을 지원하지 않습니다.`);
        }
        await appendEvent(task.id, { type: "log", message: task.modelSelectionReason });
      }
      task.llmUsed = true;
      return {
        content: response.content,
        toolCalls: response.toolCalls.map((call) => ({
          id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
        finishReason: response.finishReason,
        usage: response.usage,
      };
    },
  };
}

export async function runLlmToolLoop(task: AgentTask, maxRounds = 12): Promise<{ ok: boolean; message: string }> {
  if (!task.selectedProvider || !task.selectedModel) {
    return { ok: false, message: "No LLM provider/model selected. Configure API keys or pick a model." };
  }
  let brief = "";
  try {
    brief = await studioAgentBrief(task.projectId);
  } catch {
    brief = "";
  }
  const result = await runAgentHarness(task, {
    adapter: createGatewayHarnessAdapter(task),
    maxRounds,
    brief,
  });
  const verified = Boolean(task.verificationResults?.verified && task.guideline?.passed);
  return {
    ok: result.phase === "completed" && verified,
    message: result.message,
  };
}
