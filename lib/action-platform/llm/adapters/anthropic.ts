import { listRegistryModels } from "@/lib/action-platform/llm/registry";
import { resolveProviderApiKey } from "@/lib/action-platform/llm/secrets";
import { classifyHttpError, emptyUsage, providerFetch } from "@/lib/action-platform/llm/http";
import type {
  LLMMessage,
  LLMProvider,
  LLMRequest,
  LLMResponse,
  LLMStreamEvent,
  LLMToolCall,
  ModelInfo,
  ProviderConnectionResult,
} from "@/lib/action-platform/llm/types";

function splitSystem(messages: LLMMessage[]): { system: string; messages: unknown[] } {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const converted: unknown[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      converted.push({
        role: "user",
        content: [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }],
      });
      continue;
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      converted.push({
        role: "assistant",
        content: [
          ...(message.content ? [{ type: "text", text: message.content }] : []),
          ...message.toolCalls.map((call) => ({
            type: "tool_use",
            id: call.id,
            name: call.name,
            input: call.arguments,
          })),
        ],
      });
      continue;
    }
    converted.push({ role: message.role, content: message.content });
  }
  return { system, messages: converted };
}

async function chat(request: LLMRequest): Promise<LLMResponse> {
  const { key } = await resolveProviderApiKey("anthropic");
  if (!key) throw classifyHttpError(401, "ANTHROPIC_API_KEY missing");
  const { system, messages } = splitSystem(request.messages);
  const body = {
    model: request.model,
    max_tokens: request.maxTokens ?? 4096,
    temperature: request.temperature ?? 0.2,
    system: system || undefined,
    messages,
    tools: request.tools?.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    })),
  };
  const response = await providerFetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw classifyHttpError(response.status, text);
  const json = JSON.parse(text) as {
    id?: string;
    model?: string;
    stop_reason?: string;
    content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const contentBlocks = json.content ?? [];
  const content = contentBlocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
  const toolCalls: LLMToolCall[] = contentBlocks
    .filter((b) => b.type === "tool_use")
    .map((b, index) => ({
      id: b.id ?? `tool_${index}`,
      name: b.name ?? "unknown",
      arguments: b.input ?? {},
    }));
  return {
    id: json.id ?? `anthropic_${Date.now()}`,
    provider: "anthropic",
    model: json.model ?? request.model,
    content,
    toolCalls,
    finishReason: toolCalls.length ? "tool_calls" : json.stop_reason === "max_tokens" ? "length" : "stop",
    usage: {
      inputTokens: json.usage?.input_tokens ?? 0,
      outputTokens: json.usage?.output_tokens ?? 0,
      totalTokens: (json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0),
    },
  };
}

export const anthropicProvider: LLMProvider = {
  id: "anthropic",
  name: "Anthropic",
  async validateConnection(): Promise<ProviderConnectionResult> {
    const { key } = await resolveProviderApiKey("anthropic");
    if (!key) return { ok: false, provider: "anthropic", message: "API key not configured" };
    // Lightweight authenticated probe via tiny messages call is expensive; use models-less auth check with invalid short request handling.
    const response = await providerFetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: listRegistryModels("anthropic")[0]?.id ?? "claude-haiku-4-5",
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }],
      }),
      timeoutMs: 25_000,
    });
    const text = await response.text();
    if (!response.ok && response.status !== 400) {
      return { ok: false, provider: "anthropic", message: classifyHttpError(response.status, text).message };
    }
    return {
      ok: response.ok || response.status === 400,
      provider: "anthropic",
      message: response.ok || response.status === 400 ? "connected" : classifyHttpError(response.status, text).message,
      modelsSample: listRegistryModels("anthropic").map((m) => m.id),
    };
  },
  async listModels(): Promise<ModelInfo[]> {
    return listRegistryModels("anthropic");
  },
  generateResponse: chat,
  executeToolCalling: chat,
  getUsage: (response) => response.usage ?? emptyUsage(),
  async *streamResponse(request: LLMRequest): AsyncIterable<LLMStreamEvent> {
    try {
      const response = await chat(request);
      if (response.content) yield { type: "delta", content: response.content };
      yield { type: "done", response };
    } catch (error) {
      yield { type: "error", message: error instanceof Error ? error.message : "anthropic stream error" };
    }
  },
};
