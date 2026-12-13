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

function toMessages(messages: LLMMessage[]) {
  return messages.map((message) => {
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

function parseToolCalls(raw: unknown): LLMToolCall[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    const row = item as { id?: string; function?: { name?: string; arguments?: string } };
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(row.function?.arguments || "{}") as Record<string, unknown>;
    } catch {
      args = { raw: row.function?.arguments };
    }
    return { id: row.id ?? `xai_${index}`, name: row.function?.name ?? "unknown", arguments: args };
  });
}

async function chat(request: LLMRequest): Promise<LLMResponse> {
  const { key } = await resolveProviderApiKey("xai");
  if (!key) throw classifyHttpError(401, "XAI_API_KEY missing");
  const body = {
    model: request.model,
    messages: toMessages(request.messages),
    temperature: request.temperature ?? 0.2,
    max_tokens: request.maxTokens ?? 4096,
    tools: request.tools?.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),
  };
  const response = await providerFetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw classifyHttpError(response.status, text);
  const json = JSON.parse(text) as {
    id?: string;
    model?: string;
    choices?: Array<{ finish_reason?: string; message?: { content?: string; tool_calls?: unknown } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const choice = json.choices?.[0];
  const toolCalls = parseToolCalls(choice?.message?.tool_calls);
  return {
    id: json.id ?? `xai_${Date.now()}`,
    provider: "xai",
    model: json.model ?? request.model,
    content: choice?.message?.content ?? "",
    toolCalls,
    finishReason: toolCalls.length ? "tool_calls" : choice?.finish_reason === "length" ? "length" : "stop",
    usage: {
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      totalTokens: json.usage?.total_tokens ?? 0,
    },
  };
}

export const xaiProvider: LLMProvider = {
  id: "xai",
  name: "xAI Grok",
  async validateConnection(): Promise<ProviderConnectionResult> {
    const { key } = await resolveProviderApiKey("xai");
    if (!key) return { ok: false, provider: "xai", message: "API key not configured" };
    const response = await providerFetch("https://api.x.ai/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
      timeoutMs: 20_000,
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, provider: "xai", message: classifyHttpError(response.status, text).message };
    const json = JSON.parse(text) as { data?: Array<{ id: string }> };
    return {
      ok: true,
      provider: "xai",
      message: "connected",
      modelsSample: (json.data ?? []).slice(0, 8).map((row) => row.id),
    };
  },
  async listModels(): Promise<ModelInfo[]> {
    return listRegistryModels("xai");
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
      yield { type: "error", message: error instanceof Error ? error.message : "xai stream error" };
    }
  },
};
