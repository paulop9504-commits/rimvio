import path from "node:path";
import { ensureDir, platformRoot, readJson, writeJson } from "@/lib/action-platform/store";
import type { LLMProviderId, ProviderKeyStatus, StudioLlmPreferences } from "@/lib/action-platform/llm/types";
import { PROVIDER_META } from "@/lib/action-platform/llm/registry";

type SecretFile = {
  keys: Partial<Record<LLMProviderId, string>>;
  updatedAt: string;
};

function secretsPath(): string {
  return path.join(platformRoot(), "secrets", "provider-keys.json");
}

function prefsPath(): string {
  return path.join(platformRoot(), "secrets", "llm-preferences.json");
}

function mask(key: string): string {
  if (key.length < 8) return "••••";
  return `${key.slice(0, 3)}…${key.slice(-4)}`;
}

export async function loadSecretKeys(): Promise<SecretFile> {
  const data = await readJson<SecretFile>(secretsPath());
  return data ?? { keys: {}, updatedAt: new Date().toISOString() };
}

export async function setProviderKey(provider: LLMProviderId, apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!trimmed) throw new Error("API key가 비어 있습니다.");
  if (trimmed.length > 512) throw new Error("API key가 너무 깁니다.");
  const current = await loadSecretKeys();
  current.keys[provider] = trimmed;
  current.updatedAt = new Date().toISOString();
  await ensureDir(path.dirname(secretsPath()));
  await writeJson(secretsPath(), current);
}

export async function clearProviderKey(provider: LLMProviderId): Promise<void> {
  const current = await loadSecretKeys();
  delete current.keys[provider];
  current.updatedAt = new Date().toISOString();
  await ensureDir(path.dirname(secretsPath()));
  await writeJson(secretsPath(), current);
}

export async function resolveProviderApiKey(provider: LLMProviderId): Promise<{ key: string | null; source: ProviderKeyStatus["source"] }> {
  for (const envName of PROVIDER_META[provider].envKeys) {
    const value = process.env[envName]?.trim();
    if (value) return { key: value, source: "env" };
  }
  const secrets = await loadSecretKeys();
  const stored = secrets.keys[provider]?.trim();
  if (stored) return { key: stored, source: "secret_store" };
  return { key: null, source: "none" };
}

export async function listProviderKeyStatuses(): Promise<ProviderKeyStatus[]> {
  const providers = Object.keys(PROVIDER_META) as LLMProviderId[];
  const statuses: ProviderKeyStatus[] = [];
  for (const provider of providers) {
    const resolved = await resolveProviderApiKey(provider);
    statuses.push({
      provider,
      configured: Boolean(resolved.key),
      source: resolved.source,
      hint: resolved.key ? mask(resolved.key) : "not configured",
    });
  }
  return statuses;
}

export async function loadLlmPreferences(): Promise<StudioLlmPreferences> {
  const data = await readJson<StudioLlmPreferences>(prefsPath());
  return (
    data ?? {
      defaultMode: "auto",
      defaultProvider: null,
      defaultModel: null,
      preferredSpeed: "balanced",
      budgetMode: "balanced",
      autoFallback: true,
      updatedAt: new Date().toISOString(),
    }
  );
}

export async function saveLlmPreferences(prefs: Partial<StudioLlmPreferences>): Promise<StudioLlmPreferences> {
  const current = await loadLlmPreferences();
  const next: StudioLlmPreferences = {
    ...current,
    ...prefs,
    updatedAt: new Date().toISOString(),
  };
  await ensureDir(path.dirname(prefsPath()));
  await writeJson(prefsPath(), next);
  return next;
}

/** Never log raw keys. */
export function redactSecrets(text: string): string {
  return text
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, "sk-***")
    .replace(/AIza[a-zA-Z0-9_-]{10,}/g, "AIza***")
    .replace(/xai-[a-zA-Z0-9_-]{10,}/g, "xai-***");
}
