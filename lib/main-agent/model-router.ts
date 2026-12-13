/**
 * Main Agent LLM router — env SSOT for GPT/Gemini (SaaS keys), separate from Globe compose.
 */

import { isGeminiConfigured } from "@/lib/locate/gemini-config";
import { isOpenAiConfigured } from "@/lib/llm/openai-config";
import {
  DEFAULT_MAIN_AGENT_MODEL_ID,
  getMainAgentModelById,
  resolveAutoMainAgentModel,
  type MainAgentModelDefinition,
  type MainAgentModelProvider,
} from "@/lib/main-agent/model-registry";

export type MainAgentLlmAvailability = {
  readonly openai: boolean;
  readonly gemini: boolean;
  readonly anyConfigured: boolean;
};

export function readMainAgentLlmAvailability(): MainAgentLlmAvailability {
  const openai = isOpenAiConfigured();
  const gemini = isGeminiConfigured();
  return { openai, gemini, anyConfigured: openai || gemini };
}

export function readMainAgentLlmEnv(): {
  readonly providerOverride: MainAgentModelProvider | null;
  readonly modelIdOverride: string | null;
} {
  const providerRaw = process.env.RIMVIO_MAIN_LLM_PROVIDER?.trim().toLowerCase();
  const providerOverride =
    providerRaw === "openai" || providerRaw === "gemini" ? providerRaw : null;
  const modelIdOverride = process.env.RIMVIO_MAIN_LLM_MODEL?.trim() || null;
  return { providerOverride, modelIdOverride };
}

/** Resolved model for this Main Agent turn (orchestrator-first; LLM is assist only). */
export function resolveMainAgentModel(input?: {
  readonly preferredModelId?: string | null;
}): MainAgentModelDefinition {
  const availability = readMainAgentLlmAvailability();
  const { providerOverride, modelIdOverride } = readMainAgentLlmEnv();

  const preferred = input?.preferredModelId?.trim();
  if (preferred) {
    const found = getMainAgentModelById(preferred);
    if (found && isProviderConfigured(found.provider, availability)) {
      return found;
    }
  }

  if (modelIdOverride) {
    const found = getMainAgentModelById(modelIdOverride);
    if (found && isProviderConfigured(found.provider, availability)) {
      return found;
    }
  }

  if (providerOverride && isProviderConfigured(providerOverride, availability)) {
    const auto = resolveAutoMainAgentModel({
      openai: providerOverride === "openai",
      gemini: providerOverride === "gemini",
    });
    return auto;
  }

  if (availability.anyConfigured) {
    return resolveAutoMainAgentModel({
      openai: availability.openai,
      gemini: availability.gemini,
    });
  }

  return (
    getMainAgentModelById(DEFAULT_MAIN_AGENT_MODEL_ID) ??
    resolveAutoMainAgentModel({ openai: false, gemini: false })
  );
}

function isProviderConfigured(
  provider: MainAgentModelProvider,
  availability: MainAgentLlmAvailability,
): boolean {
  return provider === "openai" ? availability.openai : availability.gemini;
}

export function isMainAgentLlmConfigured(): boolean {
  const model = resolveMainAgentModel();
  const availability = readMainAgentLlmAvailability();
  return isProviderConfigured(model.provider, availability);
}
