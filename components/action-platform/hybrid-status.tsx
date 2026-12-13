"use client";

import { useEffect, useState } from "react";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type Cap = { capability: string; available: boolean; reason?: string; requiresOnline?: boolean };

export function HybridStatusPanel() {
  const [env, setEnv] = useState("saas");
  const [caps, setCaps] = useState<Cap[]>([]);
  const [localHubCount, setLocalHubCount] = useState(0);
  const [desktop, setDesktop] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const isDesktop = typeof window !== "undefined" && Boolean(window.rimvioDesktop);
    setDesktop(isDesktop);
    const query = isDesktop ? "?env=desktop" : "";
    void fetch(`/api/platform/hybrid/status${query}`)
      .then((response) => response.json())
      .then((body: { environment?: string; capabilities?: Cap[]; localHubCount?: number }) => {
        setEnv(body.environment ?? "saas");
        setCaps(body.capabilities ?? []);
        setLocalHubCount(body.localHubCount ?? 0);
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "load failed"));

    if (isDesktop && window.rimvioDesktop?.getEnvironment) {
      void window.rimvioDesktop.getEnvironment().then((info) => {
        setEnv(info.environment);
        setMessage(`Desktop bridge · mode ${info.mode ?? "?"} · v${info.version ?? "?"}`);
      });
    }
  }, []);

  async function createShortcut() {
    if (!window.rimvioDesktop?.createDesktopShortcut) {
      setMessage("바탕화면 바로가기는 Rimvio Desktop에서만 됩니다. npm run desktop:dev");
      return;
    }
    const result = await window.rimvioDesktop.createDesktopShortcut();
    setMessage(result.message ?? (result.ok ? "ok" : "failed"));
  }

  async function pickFolder() {
    if (!window.rimvioDesktop?.pickFolder) {
      setMessage("폴더 선택은 Desktop IPC (Phase 1 dialog) — 웹에서는 불가");
      return;
    }
    const result = await window.rimvioDesktop.pickFolder();
    setMessage(result.ok ? `선택한 폴더: ${result.path}` : result.message ?? "cancelled");
  }

  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900">
      <PlatformNav active="hybrid" />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Hybrid Platform</h1>
          <p className="mt-1 text-sm text-zinc-500">
            SaaS · Desktop · Local-First — 같은 Studio UI, 다른 Runtime Adapter.
          </p>
        </div>

        <section className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
          <p className="text-xs uppercase tracking-wide text-zinc-400">Current environment</p>
          <p className="mt-1 text-lg font-medium">{env}</p>
          <p className="mt-1 text-sm text-zinc-500">
            {desktop ? "Electron bridge detected (rimvioDesktop)" : "Browser SaaS — local FS/terminal unavailable"}
          </p>
          <p className="mt-2 text-sm text-zinc-500">Local Hub entries: {localHubCount}</p>
          {message ? <p className="mt-3 rounded-xl bg-zinc-100 px-3 py-2 text-sm text-zinc-600">{message}</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => void createShortcut()} className="rounded-full bg-zinc-900 px-4 py-1.5 text-sm text-white">
              바탕화면 바로가기
            </button>
            <button type="button" onClick={() => void pickFolder()} className="rounded-full border border-black/10 px-4 py-1.5 text-sm">
              로컬 폴더 선택
            </button>
            <a href="/platform/studio" className="rounded-full border border-black/10 px-4 py-1.5 text-sm">
              Studio
            </a>
          </div>
        </section>

        <section className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium">Capabilities</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {caps.map((cap) => (
              <li key={cap.capability} className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-2">
                <span className="font-mono text-xs text-zinc-600">{cap.capability}</span>
                <span className={`text-xs ${cap.available ? "text-emerald-600" : "text-zinc-400"}`}>
                  {cap.available ? "available" : cap.reason ?? "unavailable"}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500">
          <p className="font-medium text-zinc-700">Phase 1 shipped</p>
          <p className="mt-1">Electron Studio window · Runtime adapters · Local Hub store · shortcut/NSIS · capability UI</p>
          <p className="mt-2">Phase 2 next: Local Terminal / Build IPC · workspace FS permissions</p>
          <p className="mt-1">
            Run desktop: <code className="rounded bg-zinc-100 px-1">npm run desktop:studio</code> (with{" "}
            <code className="rounded bg-zinc-100 px-1">npm run dev</code>)
          </p>
        </section>
      </main>
    </div>
  );
}
