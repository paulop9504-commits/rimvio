/**
 * Main Agent model catalog — Cursor-style picker (consumer Main, not Hub Operator).
 * Reuses Operator definitions; Main may expose a smaller default set in UI later.
 */

import {
  DEFAULT_OPERATOR_MODEL_ID,
  OPERATOR_MODELS,
  type OperatorModelDefinition,
  type OperatorModelId,
  type OperatorModelProvider,
  getOperatorModelById,
  isOperatorModelAvailable,
  resolveAutoOperatorModel,
} from "@/lib/hub/dev/operator-model-registry";

export type MainAgentModelProvider = OperatorModelProvider;
export type MainAgentModelDefinition = OperatorModelDefinition;
export type MainAgentModelId = OperatorModelId;

export const MAIN_AGENT_MODELS = OPERATOR_MODELS;
export const DEFAULT_MAIN_AGENT_MODEL_ID = DEFAULT_OPERATOR_MODEL_ID;

export { getOperatorModelById as getMainAgentModelById };
export { isOperatorModelAvailable as isMainAgentModelAvailable };
export { resolveAutoOperatorModel as resolveAutoMainAgentModel };

export function listMainAgentModelsForPicker(
  configured: Partial<Record<MainAgentModelProvider, boolean>>,
): readonly MainAgentModelDefinition[] {
  return MAIN_AGENT_MODELS.filter((m) => isOperatorModelAvailable(m, configured));
}

export function filterMainAgentModels(query: string): readonly MainAgentModelDefinition[] {
  const q = query.trim().toLowerCase();
  if (!q) return MAIN_AGENT_MODELS;
  return MAIN_AGENT_MODELS.filter(
    (m) =>
      m.label.toLowerCase().includes(q) ||
      m.description.toLowerCase().includes(q) ||
      m.provider.includes(q),
  );
}
