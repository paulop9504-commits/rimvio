"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type ProviderRow = {
  id: string;
  name: string;
  envKeys: string[];
  status?: { configured: boolean; source: string; hint: string };
  models: Array<{ id: string; displayName: string; capabilities: Record<string, boolean> }>;
};

export function LlmSettingsPanel() {
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [prefs, setPrefs] = useState({
    defaultMode: "auto",
    preferredSpeed: "balanced",
    budgetMode: "balanced",
    autoFallback: true,
  });

  async function reload() {
    const [providerRes, prefRes] = await Promise.all([
      fetch("/api/platform/llm/providers"),
      fetch("/api/platform/llm/preferences"),
    ]);
    const providerBody = (await providerRes.json()) as { providers?: ProviderRow[] };
    const prefBody = (await prefRes.json()) as { preferences?: typeof prefs };
    setProviders(providerBody.providers ?? []);
    if (prefBody.preferences) setPrefs(prefBody.preferences as typeof prefs);
  }

  useEffect(() => {
    void reload().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "load failed"));
  }, []);

  async function saveKey(provider: string) {
    setPending(provider);
    setMessage(null);
    try {
      const response = await fetch("/api/platform/llm/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: keys[provider] ?? "", action: "set" }),
      });
      const body = (await response.json()) as { message?: string };
      setMessage(body.message ?? (response.ok ? "ok" : "failed"));
      setKeys((prev) => ({ ...prev, [provider]: "" }));
      await reload();
    } finally {
      setPending(null);
    }
  }

  async function testProvider(provider: string) {
    setPending(`test-${provider}`);
    setMessage(null);
    try {
      const response = await fetch("/api/platform/llm/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, action: "test" }),
      });
      const body = (await response.json()) as { result?: { ok: boolean; message: string; modelsSample?: string[] } };
      setMessage(
        body.result
          ? `${provider}: ${body.result.ok ? "connected" : "failed"} — ${body.result.message}${
              body.result.modelsSample?.length ? ` · ${body.result.modelsSample.slice(0, 3).join(", ")}` : ""
            }`
          : "test failed",
      );
    } finally {
      setPending(null);
    }
  }

  async function clearKey(provider: string) {
    setPending(`clear-${provider}`);
    try {
      await fetch("/api/platform/llm/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, action: "clear" }),
      });
      await reload();
      setMessage(`${provider} store key cleared`);
    } finally {
      setPending(null);
    }
  }

  async function savePrefs() {
    setPending("prefs");
    try {
      await fetch("/api/platform/llm/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      setMessage("preferences saved");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="min-h-dvh bg-[#0e0e11] text-zinc-100">
      <PlatformNav active="studio" tone="dark" />
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-zinc-500">
              <Link href="/platform/studio" className="hover:text-zinc-300">
                Studio
              </Link>{" "}
              / Settings
            </p>
            <h1 className="text-lg font-medium">AI Provider Settings</h1>
            <p className="mt-1 text-sm text-zinc-400">Keys stay on the server. Never logged. Env vars also work.</p>
          </div>
        </div>

        {message ? <p className="rounded-xl bg-white/5 px-3 py-2 text-sm text-zinc-300">{message}</p> : null}

        <section className="space-y-3 rounded-2xl border border-white/10 p-4">
          <h2 className="text-sm text-zinc-400">Defaults</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-zinc-500">
              Mode
              <select
                value={prefs.defaultMode}
                onChange={(event) => setPrefs((prev) => ({ ...prev, defaultMode: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#16161c] px-2 py-1.5 text-sm"
              >
                <option value="auto">Auto</option>
                <option value="manual">Manual</option>
              </select>
            </label>
            <label className="text-xs text-zinc-500">
              Speed
              <select
                value={prefs.preferredSpeed}
                onChange={(event) => setPrefs((prev) => ({ ...prev, preferredSpeed: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#16161c] px-2 py-1.5 text-sm"
              >
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="quality">Quality</option>
              </select>
            </label>
            <label className="text-xs text-zinc-500">
              Budget
              <select
                value={prefs.budgetMode}
                onChange={(event) => setPrefs((prev) => ({ ...prev, budgetMode: event.target.value }))}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#16161c] px-2 py-1.5 text-sm"
              >
                <option value="economy">Economy</option>
                <option value="balanced">Balanced</option>
                <option value="premium">Premium</option>
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={prefs.autoFallback}
              onChange={(event) => setPrefs((prev) => ({ ...prev, autoFallback: event.target.checked }))}
            />
            Auto fallback on rate limit / timeout (Auto mode only)
          </label>
          <button
            type="button"
            onClick={() => void savePrefs()}
            disabled={pending !== null}
            className="rounded-full bg-violet-500 px-4 py-1.5 text-sm disabled:opacity-40"
          >
            Save preferences
          </button>
        </section>

        {providers.map((provider) => (
          <section key={provider.id} className="space-y-3 rounded-2xl border border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium">{provider.name}</h2>
                <p className="text-xs text-zinc-500">
                  {provider.status?.configured
                    ? `connected · ${provider.status.source} · ${provider.status.hint}`
                    : `not configured · env: ${provider.envKeys.join(" / ")}`}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void testProvider(provider.id)}
                  disabled={pending !== null}
                  className="rounded-full border border-white/15 px-3 py-1 text-xs disabled:opacity-40"
                >
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => void clearKey(provider.id)}
                  disabled={pending !== null}
                  className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-400 disabled:opacity-40"
                >
                  Clear store key
                </button>
              </div>
            </div>
            <input
              type="password"
              placeholder="API key (server-only)"
              value={keys[provider.id] ?? ""}
              onChange={(event) => setKeys((prev) => ({ ...prev, [provider.id]: event.target.value }))}
              className="w-full rounded-xl border border-white/10 bg-[#16161c] px-3 py-2 text-sm outline-none"
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => void saveKey(provider.id)}
              disabled={pending !== null || !(keys[provider.id] ?? "").trim()}
              className="rounded-full bg-violet-500 px-4 py-1.5 text-sm disabled:opacity-40"
            >
              Save & test
            </button>
            <ul className="flex flex-wrap gap-1.5">
              {provider.models.map((model) => (
                <li key={model.id} className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">
                  {model.displayName}
                  {model.capabilities.toolCalling ? " · tools" : ""}
                  {model.capabilities.vision ? " · vision" : ""}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
