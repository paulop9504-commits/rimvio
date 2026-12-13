import {
  DEFAULT_MAIN_AGENT_MODEL_ID,
  getMainAgentModelById,
  resolveAutoMainAgentModel,
  type MainAgentModelDefinition,
  type MainAgentModelId,
  type MainAgentModelProvider,
} from "@/lib/main-agent/model-registry";

const MODEL_KEY = "rimvio-main-agent-model";
const AUTO_KEY = "rimvio-main-agent-model-auto";

export type MainAgentModelPreference = {
  readonly modelId: MainAgentModelId;
  readonly auto: boolean;
};

export function readMainAgentModelPreference(): MainAgentModelPreference {
  if (typeof window === "undefined") {
    return { modelId: DEFAULT_MAIN_AGENT_MODEL_ID, auto: true };
  }
  const storedId = window.localStorage.getItem(MODEL_KEY);
  const model = getMainAgentModelById(storedId ?? "");
  const autoRaw = window.localStorage.getItem(AUTO_KEY);
  return {
    modelId: (model?.id ?? DEFAULT_MAIN_AGENT_MODEL_ID) as MainAgentModelId,
    auto: autoRaw == null ? true : autoRaw === "1",
  };
}

export function writeMainAgentModelPreference(preference: MainAgentModelPreference): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(MODEL_KEY, preference.modelId);
  window.localStorage.setItem(AUTO_KEY, preference.auto ? "1" : "0");
}

export function resolveActiveMainAgentModel(input: {
  preference: MainAgentModelPreference;
  configured: Partial<Record<MainAgentModelProvider, boolean>>;
}): MainAgentModelDefinition {
  if (input.preference.auto) {
    return resolveAutoMainAgentModel(input.configured);
  }
  const pick = getMainAgentModelById(input.preference.modelId);
  if (pick && input.configured[pick.provider]) {
    return pick;
  }
  return resolveAutoMainAgentModel(input.configured);
}

export const MAIN_AGENT_MODEL_PREFERENCE_EVENT = "rimvio:main-agent-model-preference";

export function emitMainAgentModelPreferenceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(MAIN_AGENT_MODEL_PREFERENCE_EVENT));
}

const SESSION_ACTIVE_KEY = "rimvio-main-agent-active-model";

export type ActiveMainAgentModelSession = {
  readonly id: string;
  readonly label: string;
  readonly provider: MainAgentModelProvider;
};

export function writeActiveMainAgentModelSession(model: MainAgentModelDefinition): void {
  if (typeof window === "undefined") return;
  const payload: ActiveMainAgentModelSession = {
    id: model.id,
    label: model.label,
    provider: model.provider,
  };
  window.sessionStorage.setItem(SESSION_ACTIVE_KEY, JSON.stringify(payload));
}

export function readActiveMainAgentModelSession(): ActiveMainAgentModelSession | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(SESSION_ACTIVE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ActiveMainAgentModelSession;
  } catch {
    return null;
  }
}

/** Model id sent with the next Agent Run (Cursor composer). */
export function readSelectedMainAgentModelIdForRun(
  configured: Partial<Record<MainAgentModelProvider, boolean>>,
): string | null {
  const preference = readMainAgentModelPreference();
  const active = resolveActiveMainAgentModel({ preference, configured });
  if (!configured[active.provider]) {
    return null;
  }
  return active.id;
}
