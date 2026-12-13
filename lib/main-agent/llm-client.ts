/**
 * Main Agent LLM — explicit model id; does not use COMPOSE_LLM_PROVIDER.
 */

import { callGeminiTextJson } from "@/lib/llm/gemini-text-client";
import { callOpenAiTextJsonDirect } from "@/lib/llm/openai-json-client";
import {
  isMainAgentLlmConfigured,
  resolveMainAgentModel,
} from "@/lib/main-agent/model-router";

type MainAgentLlmJsonInput = {
  systemPrompt: string;
  userText: string;
  temperature?: number;
};

export async function callMainAgentLlmJson(
  input: MainAgentLlmJsonInput,
  options?: { readonly preferredModelId?: string | null },
): Promise<{ text: string | null; modelId: string }> {
  const model = resolveMainAgentModel({ preferredModelId: options?.preferredModelId });
  if (!isMainAgentLlmConfigured()) {
    return { text: null, modelId: model.id };
  }

  if (model.provider === "gemini") {
    const text = await callGeminiTextJson({
      ...input,
      model: model.id,
    });
    return { text, modelId: model.id };
  }

  const text = await callOpenAiTextJsonDirect({
    ...input,
    model: model.id,
  });
  return { text, modelId: model.id };
}
