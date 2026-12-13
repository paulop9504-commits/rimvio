import { anthropicProvider } from "@/lib/action-platform/llm/adapters/anthropic";
import { geminiProvider } from "@/lib/action-platform/llm/adapters/gemini";
import { openaiProvider } from "@/lib/action-platform/llm/adapters/openai";
import { xaiProvider } from "@/lib/action-platform/llm/adapters/xai";
import { ProviderHttpError } from "@/lib/action-platform/llm/http";
import { getRegistryModel, listRegistryModels } from "@/lib/action-platform/llm/registry";
import { listProviderKeyStatuses, loadLlmPreferences, resolveProviderApiKey } from "@/lib/action-platform/llm/secrets";
import type {
  LLMProvider,
  LLMProviderId,
  LLMRequest,
  LLMResponse,
  LLMStreamEvent,
  ModelInfo,
  ProviderConnectionResult,
} from "@/lib/action-platform/llm/types";

const PROVIDERS: Record<LLMProviderId, LLMProvider> = {
  openai: openaiProvider,
  anthropic: anthropicProvider,
  gemini: geminiProvider,
  xai: xaiProvider,
};

export function getProvider(id: LLMProviderId): LLMProvider {
  return PROVIDERS[id];
}

export function listProviders(): LLMProvider[] {
  return Object.values(PROVIDERS);
}

export async function validateProvider(id: LLMProviderId): Promise<ProviderConnectionResult> {
  return PROVIDERS[id].validateConnection();
}

export async function validateAllProviders(): Promise<ProviderConnectionResult[]> {
  const results: ProviderConnectionResult[] = [];
  for (const provider of listProviders()) {
    const status = await listProviderKeyStatuses();
    const configured = status.find((row) => row.provider === provider.id)?.configured;
    if (!configured) {
      results.push({ ok: false, provider: provider.id, message: "API key not configured" });
      continue;
    }
    results.push(await provider.validateConnection());
  }
  return results;
}

export async function listAvailableModels(): Promise<ModelInfo[]> {
  const statuses = await listProviderKeyStatuses();
  const configured = new Set(statuses.filter((row) => row.configured).map((row) => row.provider));
  return listRegistryModels().map((model) => ({
    ...model,
    enabled: model.enabled && configured.has(model.provider),
  }));
}

async function withRetry(run: () => Promise<LLMResponse>, attempts = 2): Promise<LLMResponse> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (error instanceof ProviderHttpError && error.retryable && i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

export async function gatewayGenerate(
  providerId: LLMProviderId,
  request: LLMRequest,
): Promise<LLMResponse> {
  const model = getRegistryModel(request.model);
  if (model && model.provider !== providerId) {
    throw new Error(`Model ${request.model} belongs to ${model.provider}, not ${providerId}`);
  }
  if (model && request.tools?.length && !model.capabilities.toolCalling) {
    throw new Error(`Model ${request.model} does not support tool calling`);
  }
  const { key } = await resolveProviderApiKey(providerId);
  if (!key) throw new ProviderHttpError(`${providerId} API key not configured`, 401, "auth", false);
  return withRetry(() => PROVIDERS[providerId].executeToolCalling(request));
}

export async function *gatewayStream(
  providerId: LLMProviderId,
  request: LLMRequest,
): AsyncIterable<LLMStreamEvent> {
  yield* PROVIDERS[providerId].streamResponse(request);
}

export async function gatewayWithFallback(
  primary: { provider: LLMProviderId; model: string },
  request: LLMRequest,
  options?: { allowFallback?: boolean },
): Promise<{ response: LLMResponse; used: { provider: LLMProviderId; model: string }; fellBack: boolean }> {
  const prefs = await loadLlmPreferences();
  const allowFallback = options?.allowFallback ?? prefs.autoFallback;
  try {
    const response = await gatewayGenerate(primary.provider, { ...request, model: primary.model });
    return { response, used: primary, fellBack: false };
  } catch (error) {
    if (!allowFallback) throw error;
    if (!(error instanceof ProviderHttpError) || !error.retryable) throw error;
    const statuses = await listProviderKeyStatuses();
    const candidates = listRegistryModels().filter(
      (model) =>
        model.enabled &&
        model.id !== primary.model &&
        statuses.some((row) => row.provider === model.provider && row.configured) &&
        (!request.tools?.length || model.capabilities.toolCalling),
    );
    for (const candidate of candidates) {
      try {
        const response = await gatewayGenerate(candidate.provider, { ...request, model: candidate.id });
        return {
          response,
          used: { provider: candidate.provider, model: candidate.id },
          fellBack: true,
        };
      } catch {
        continue;
      }
    }
    throw error;
  }
}
