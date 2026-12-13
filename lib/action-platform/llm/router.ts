import { getRegistryModel, listRegistryModels } from "@/lib/action-platform/llm/registry";
import { listProviderKeyStatuses, loadLlmPreferences } from "@/lib/action-platform/llm/secrets";
import type {
  LLMProviderId,
  ModelRoutingRequest,
  ModelSelection,
  ModelSelectionMode,
} from "@/lib/action-platform/llm/types";

export type ModelRouter = {
  selectModel(request: ModelRoutingRequest): Promise<ModelSelection>;
};

export function classifyTaskType(utterance: string, mode: string): { taskType: string; complexity: "low" | "medium" | "high" } {
  const text = utterance.toLowerCase();
  if (/리뷰|review/.test(text) || mode === "review") return { taskType: "code_review", complexity: "medium" };
  if (/오류|에러|버그|debug|고치/.test(text) || mode === "debug") return { taskType: "error_analysis", complexity: "medium" };
  if (/리팩터|refactor|전체/.test(text)) return { taskType: "complex_refactor", complexity: "high" };
  if (/action|만들어|개발|쿠팡|가격|다중|multi/.test(text) || mode === "rimvio_guide") {
    return { taskType: "autonomous_coding", complexity: "high" };
  }
  if (/ui|화면|브라우저|preview/.test(text)) return { taskType: "ui_analysis", complexity: "medium" };
  if (/설명|뭐야|무엇/.test(text)) return { taskType: "simple_question", complexity: "low" };
  return { taskType: "file_edit", complexity: "medium" };
}

export const modelRouter: ModelRouter = {
  async selectModel(request: ModelRoutingRequest): Promise<ModelSelection> {
    const prefs = await loadLlmPreferences();
    const statuses = await listProviderKeyStatuses();
    const available = new Set(
      statuses.filter((row) => row.configured && request.availableProviders.includes(row.provider)).map((row) => row.provider),
    );
    const speed = request.preferredSpeed ?? prefs.preferredSpeed;
    const budget = request.budgetMode ?? prefs.budgetMode;

    let candidates = listRegistryModels().filter((model) => available.has(model.provider));
    if (request.requiresToolCalling) candidates = candidates.filter((m) => m.capabilities.toolCalling);
    if (request.requiresVision) candidates = candidates.filter((m) => m.capabilities.vision);
    if (request.contextSize > 100_000) candidates = candidates.filter((m) => m.capabilities.longContext);

    if (candidates.length === 0) {
      return {
        mode: "auto",
        provider: null,
        model: null,
        reason: "연결된 Provider/모델이 없습니다. Settings에서 API Key를 등록하세요.",
      };
    }

    const score = (model: (typeof candidates)[number]) => {
      let value = 0;
      if (speed === "fast" && model.tier === "fast") value += 3;
      if (speed === "quality" && model.tier === "quality") value += 3;
      if (speed === "balanced" && model.tier === "balanced") value += 2;
      if (budget === "economy" && model.economy === "economy") value += 3;
      if (budget === "premium" && model.economy === "premium") value += 2;
      if (budget === "balanced" && model.economy === "balanced") value += 2;
      if (request.complexity === "high" && model.tier === "quality") value += 4;
      if (request.complexity === "low" && model.tier === "fast") value += 3;
      if (request.taskType === "autonomous_coding" && model.capabilities.toolCalling) value += 2;
      if (request.taskType === "code_review" && model.provider === "anthropic") value += 2;
      if (request.taskType === "ui_analysis" && model.capabilities.vision) value += 2;
      return value;
    };

    candidates.sort((a, b) => score(b) - score(a));
    const chosen = candidates[0]!;
    return {
      mode: "auto",
      provider: chosen.provider,
      model: chosen.id,
      reason: `Auto selected ${chosen.displayName} for ${request.taskType} (${request.complexity})`,
    };
  },
};

export async function resolveTaskModelSelection(input: {
  mode: ModelSelectionMode;
  provider?: LLMProviderId | null;
  model?: string | null;
  utterance: string;
  agentMode: string;
  requiresToolCalling?: boolean;
  requiresVision?: boolean;
  contextSize?: number;
}): Promise<ModelSelection> {
  if (input.mode === "manual") {
    if (!input.provider || !input.model) {
      return {
        mode: "manual",
        provider: input.provider ?? null,
        model: input.model ?? null,
        reason: "Manual mode requires provider and model",
        warning: "Provider/Model을 선택하세요.",
      };
    }
    const info = getRegistryModel(input.model);
    const warning =
      info && input.requiresToolCalling && !info.capabilities.toolCalling
        ? "선택한 모델은 Tool Calling을 지원하지 않습니다."
        : info && input.requiresVision && !info.capabilities.vision
          ? "선택한 모델은 Vision을 지원하지 않습니다."
          : undefined;
    return {
      mode: "manual",
      provider: input.provider,
      model: input.model,
      reason: `Manual: ${input.provider}/${input.model}`,
      warning,
    };
  }

  const classified = classifyTaskType(input.utterance, input.agentMode);
  const statuses = await listProviderKeyStatuses();
  const availableProviders = statuses.filter((row) => row.configured).map((row) => row.provider);
  return modelRouter.selectModel({
    taskType: classified.taskType,
    complexity: classified.complexity,
    requiresToolCalling: input.requiresToolCalling ?? true,
    requiresVision: input.requiresVision ?? false,
    contextSize: input.contextSize ?? 8_000,
    availableProviders,
  });
}
