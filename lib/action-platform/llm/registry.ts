import type { LLMProviderId, ModelInfo } from "@/lib/action-platform/llm/types";

/** Configurable model catalog — IDs are not hard-wired in agent logic. */
export const DEFAULT_MODEL_REGISTRY: ModelInfo[] = [
  {
    id: "gpt-4.1",
    provider: "openai",
    displayName: "GPT-4.1",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: true, longContext: true },
    contextWindow: 1_000_000,
    enabled: true,
    tier: "quality",
    economy: "premium",
  },
  {
    id: "gpt-4.1-mini",
    provider: "openai",
    displayName: "GPT-4.1 mini",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: true, longContext: true },
    contextWindow: 1_000_000,
    enabled: true,
    tier: "fast",
    economy: "economy",
  },
  {
    id: "gpt-4o",
    provider: "openai",
    displayName: "GPT-4o",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: true, longContext: true },
    contextWindow: 128_000,
    enabled: true,
    tier: "balanced",
    economy: "balanced",
  },
  {
    id: "claude-sonnet-4-5",
    provider: "anthropic",
    displayName: "Claude Sonnet 4.5",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: false, longContext: true },
    contextWindow: 200_000,
    enabled: true,
    tier: "quality",
    economy: "premium",
  },
  {
    id: "claude-haiku-4-5",
    provider: "anthropic",
    displayName: "Claude Haiku 4.5",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: false, longContext: true },
    contextWindow: 200_000,
    enabled: true,
    tier: "fast",
    economy: "economy",
  },
  {
    id: "gemini-2.5-pro",
    provider: "gemini",
    displayName: "Gemini 2.5 Pro",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: true, longContext: true },
    contextWindow: 1_000_000,
    enabled: true,
    tier: "quality",
    economy: "premium",
  },
  {
    id: "gemini-2.5-flash",
    provider: "gemini",
    displayName: "Gemini 2.5 Flash",
    capabilities: { toolCalling: true, streaming: true, vision: true, structuredOutput: true, longContext: true },
    contextWindow: 1_000_000,
    enabled: true,
    tier: "fast",
    economy: "economy",
  },
  {
    id: "grok-3",
    provider: "xai",
    displayName: "Grok 3",
    capabilities: { toolCalling: true, streaming: true, vision: false, structuredOutput: false, longContext: true },
    contextWindow: 131_072,
    enabled: true,
    tier: "quality",
    economy: "premium",
  },
  {
    id: "grok-3-mini",
    provider: "xai",
    displayName: "Grok 3 mini",
    capabilities: { toolCalling: true, streaming: true, vision: false, structuredOutput: false, longContext: true },
    contextWindow: 131_072,
    enabled: true,
    tier: "fast",
    economy: "economy",
  },
];

export function listRegistryModels(provider?: LLMProviderId): ModelInfo[] {
  return DEFAULT_MODEL_REGISTRY.filter((model) => model.enabled && (!provider || model.provider === provider));
}

export function getRegistryModel(modelId: string): ModelInfo | null {
  return DEFAULT_MODEL_REGISTRY.find((model) => model.id === modelId) ?? null;
}

export const PROVIDER_META: Record<LLMProviderId, { name: string; envKeys: string[] }> = {
  openai: { name: "OpenAI", envKeys: ["OPENAI_API_KEY"] },
  anthropic: { name: "Anthropic", envKeys: ["ANTHROPIC_API_KEY"] },
  gemini: { name: "Google Gemini", envKeys: ["GEMINI_API_KEY", "GOOGLE_GEMINI_API_KEY"] },
  xai: { name: "xAI Grok", envKeys: ["XAI_API_KEY", "GROK_API_KEY"] },
};
