"use client";

import { useEffect, useState } from "react";
import type { StudioSearchHit } from "@/lib/action-platform/studio-quality";

export function StudioSearchModal({
  open,
  projectId,
  onClose,
  onOpenFile,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onOpenFile: (path: string) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<StudioSearchHit[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || q.trim().length < 1) {
      setHits([]);
      return;
    }
    const handle = window.setTimeout(() => {
      setPending(true);
      setError(null);
      void fetch(`/api/platform/studio/projects/${projectId}/search?q=${encodeURIComponent(q)}`)
        .then(async (response) => {
          const json = (await response.json()) as { ok: boolean; hits?: StudioSearchHit[]; message?: string };
          if (!json.ok) throw new Error(json.message ?? "search failed");
          setHits(json.hits ?? []);
        })
        .catch((reason) => {
          setError(reason instanceof Error ? reason.message : "search failed");
          setHits([]);
        })
        .finally(() => setPending(false));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [open, projectId, q]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]" onClick={onClose}>
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-[#121218] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-white/10 px-3 py-2">
          <input
            autoFocus
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search in project files & Resource Pools…"
            className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
          />
        </div>
        <div className="max-h-80 overflow-auto p-2">
          {pending ? <p className="px-2 py-3 text-xs text-zinc-500">Searching…</p> : null}
          {error ? <p className="px-2 py-3 text-xs text-red-300">{error}</p> : null}
          {!pending && !error && q.trim() && hits.length === 0 ? (
            <p className="px-2 py-3 text-xs text-zinc-600">No matches</p>
          ) : null}
          <ul className="space-y-1">
            {hits.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-white/5"
                  onClick={() => {
                    if (hit.path) {
                      onOpenFile(hit.path);
                      onClose();
                    }
                  }}
                  disabled={!hit.path}
                >
                  <span className="text-xs text-zinc-200">{hit.title}</span>
                  <span className="text-[10px] text-zinc-500">
                    {hit.kind} · {hit.detail}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <p className="border-t border-white/10 px-3 py-2 text-[10px] text-zinc-600">Esc to close · file hits open editor</p>
      </div>
    </div>
  );
}
