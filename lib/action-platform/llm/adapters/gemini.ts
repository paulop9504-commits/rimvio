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

function toGeminiContents(messages: LLMMessage[]) {
  const contents: Array<{ role: string; parts: unknown[] }> = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: message.name, response: { result: message.content } } }],
      });
      continue;
    }
    if (message.role === "assistant") {
      const parts: unknown[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: call.arguments } });
      }
      contents.push({ role: "model", parts });
      continue;
    }
    contents.push({ role: "user", parts: [{ text: message.content }] });
  }
  return contents;
}

async function chat(request: LLMRequest): Promise<LLMResponse> {
  const { key } = await resolveProviderApiKey("gemini");
  if (!key) throw classifyHttpError(401, "GEMINI_API_KEY missing");
  const system = request.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:generateContent?key=${encodeURIComponent(key)}`;
  const body = {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: toGeminiContents(request.messages),
    tools: request.tools?.length
      ? [
          {
            functionDeclarations: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
          },
        ]
      : undefined,
    generationConfig: {
      temperature: request.temperature ?? 0.2,
      maxOutputTokens: request.maxTokens ?? 4096,
    },
  };
  const response = await providerFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw classifyHttpError(response.status, text);
  const json = JSON.parse(text) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; functionCall?: { name?: string; args?: Record<string, unknown> } }> };
      finishReason?: string;
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  };
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const content = parts.map((p) => p.text ?? "").filter(Boolean).join("\n");
  const toolCalls: LLMToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p, index) => ({
      id: `gemini_tool_${index}`,
      name: p.functionCall?.name ?? "unknown",
      arguments: p.functionCall?.args ?? {},
    }));
  return {
    id: `gemini_${Date.now()}`,
    provider: "gemini",
    model: request.model,
    content,
    toolCalls,
    finishReason: toolCalls.length ? "tool_calls" : json.candidates?.[0]?.finishReason === "MAX_TOKENS" ? "length" : "stop",
    usage: {
      inputTokens: json.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
      totalTokens: json.usageMetadata?.totalTokenCount ?? 0,
    },
  };
}

export const geminiProvider: LLMProvider = {
  id: "gemini",
  name: "Google Gemini",
  async validateConnection(): Promise<ProviderConnectionResult> {
    const { key } = await resolveProviderApiKey("gemini");
    if (!key) return { ok: false, provider: "gemini", message: "API key not configured" };
    const response = await providerFetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
      { timeoutMs: 20_000 },
    );
    const text = await response.text();
    if (!response.ok) return { ok: false, provider: "gemini", message: classifyHttpError(response.status, text).message };
    const json = JSON.parse(text) as { models?: Array<{ name?: string }> };
    return {
      ok: true,
      provider: "gemini",
      message: "connected",
      modelsSample: (json.models ?? []).slice(0, 8).map((m) => (m.name ?? "").replace(/^models\//, "")),
    };
  },
  async listModels(): Promise<ModelInfo[]> {
    return listRegistryModels("gemini");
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
      yield { type: "error", message: error instanceof Error ? error.message : "gemini stream error" };
    }
  },
};
