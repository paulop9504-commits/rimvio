/** Multi-LLM gateway contracts for Studio coding agent. */

export type LLMProviderId = "openai" | "anthropic" | "gemini" | "xai";

export type ModelSelectionMode = "auto" | "manual";

export type LLMFinishReason = "stop" | "tool_calls" | "length" | "error";

export type LLMToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LLMToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type LLMMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: LLMToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export type LLMUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost?: number;
};

export type LLMRequest = {
  model: string;
  messages: LLMMessage[];
  tools?: LLMToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  toolChoice?: "auto" | "none" | "required";
};

export type LLMResponse = {
  id: string;
  provider: LLMProviderId;
  model: string;
  content: string;
  toolCalls: LLMToolCall[];
  finishReason: LLMFinishReason;
  usage: LLMUsage;
  rawError?: string;
};

export type LLMStreamEvent =
  | { type: "delta"; content: string }
  | { type: "tool_call_delta"; toolCallId: string; name?: string; argumentsDelta?: string }
  | { type: "done"; response: LLMResponse }
  | { type: "error"; message: string };

export type ProviderConnectionResult = {
  ok: boolean;
  provider: LLMProviderId;
  message: string;
  modelsSample?: string[];
};

export type ModelInfo = {
  id: string;
  provider: LLMProviderId;
  displayName: string;
  capabilities: {
    toolCalling: boolean;
    streaming: boolean;
    vision: boolean;
    structuredOutput: boolean;
    longContext: boolean;
  };
  contextWindow?: number;
  enabled: boolean;
  tier?: "fast" | "balanced" | "quality";
  economy?: "economy" | "balanced" | "premium";
};

export type LLMProvider = {
  id: LLMProviderId;
  name: string;
  validateConnection(): Promise<ProviderConnectionResult>;
  listModels(): Promise<ModelInfo[]>;
  generateResponse(request: LLMRequest): Promise<LLMResponse>;
  streamResponse(request: LLMRequest): AsyncIterable<LLMStreamEvent>;
  executeToolCalling(request: LLMRequest): Promise<LLMResponse>;
  getUsage(response: LLMResponse): LLMUsage;
};

export type ModelRoutingRequest = {
  taskType: string;
  complexity: "low" | "medium" | "high";
  requiresToolCalling: boolean;
  requiresVision: boolean;
  contextSize: number;
  preferredSpeed?: "fast" | "balanced" | "quality";
  budgetMode?: "economy" | "balanced" | "premium";
  availableProviders: LLMProviderId[];
};

export type ModelSelection = {
  mode: ModelSelectionMode;
  provider: LLMProviderId | null;
  model: string | null;
  reason: string;
  estimatedCost?: number;
  warning?: string;
};

export type StudioLlmPreferences = {
  defaultMode: ModelSelectionMode;
  defaultProvider: LLMProviderId | null;
  defaultModel: string | null;
  preferredSpeed: "fast" | "balanced" | "quality";
  budgetMode: "economy" | "balanced" | "premium";
  autoFallback: boolean;
  updatedAt: string;
};

export type ProviderKeyStatus = {
  provider: LLMProviderId;
  configured: boolean;
  source: "env" | "secret_store" | "none";
  hint: string;
};
