export {
  MAIN_AGENT_MODELS,
  DEFAULT_MAIN_AGENT_MODEL_ID,
  listMainAgentModelsForPicker,
  filterMainAgentModels,
  getMainAgentModelById,
  isMainAgentModelAvailable,
} from "@/lib/main-agent/model-registry";
export {
  readMainAgentModelPreference,
  writeMainAgentModelPreference,
  resolveActiveMainAgentModel,
  emitMainAgentModelPreferenceChanged,
  writeActiveMainAgentModelSession,
  readActiveMainAgentModelSession,
  readSelectedMainAgentModelIdForRun,
  MAIN_AGENT_MODEL_PREFERENCE_EVENT,
  type MainAgentModelPreference,
  type ActiveMainAgentModelSession,
} from "@/lib/main-agent/model-preference";
export {
  readMainAgentLlmAvailability,
  readMainAgentLlmEnv,
  resolveMainAgentModel,
  isMainAgentLlmConfigured,
  type MainAgentLlmAvailability,
} from "@/lib/main-agent/model-router";
export { callMainAgentLlmJson } from "@/lib/main-agent/llm-client";
export {
  runMainAgentPlannerAssist,
  type MainAgentPlannerAssistResult,
} from "@/lib/main-agent/planner-assist";
export {
  classifyAgentSurface,
  MAIN_AGENT_SURFACE_PREFIXES,
  HUB_AGENT_SURFACE_PREFIXES,
  type RimvioAgentSurface,
} from "@/lib/main-agent/surface-boundary";
