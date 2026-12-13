"use client";

import { useEffect, useMemo, useState } from "react";
import type { ResourcePassport, ResourcePoolKind } from "@/lib/resource-pools/types";

type PoolMeta = { kind: ResourcePoolKind; label: string; phase: number; mvp: boolean };

export function ResourcePoolsPanel({
  projectId,
  query,
  attachedKeys,
  selectedKey,
  onSelect,
  onAttach,
}: {
  projectId: string;
  query: string;
  attachedKeys: Set<string>;
  selectedKey: string | null;
  onSelect: (resource: ResourcePassport) => void;
  onAttach: (resource: ResourcePassport) => void;
}) {
  const [pools, setPools] = useState<PoolMeta[]>([]);
  const [resources, setResources] = useState<ResourcePassport[]>([]);
  const [open, setOpen] = useState<Record<string, boolean>>({ data: true, ontology: true, knowledge: true, formula: true });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/platform/resource-pools?seed=1&q=${encodeURIComponent(query)}`);
        const json = (await res.json()) as {
          ok: boolean;
          pools: PoolMeta[];
          resources: ResourcePassport[];
          message?: string;
        };
        if (!json.ok) throw new Error(json.message ?? "pools load failed");
        if (!cancelled) {
          setPools(json.pools);
          setResources(json.resources);
          setError(null);
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "pools load failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [query, projectId]);

  const byPool = useMemo(() => {
    const map = new Map<ResourcePoolKind, ResourcePassport[]>();
    for (const row of resources) {
      const list = map.get(row.pool) ?? [];
      list.push(row);
      map.set(row.pool, list);
    }
    return map;
  }, [resources]);

  return (
    <div className="border-t border-white/10">
      <div className="px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">라이브러리</p>
        <p className="text-[9px] text-zinc-600">재사용 자원 — 프로젝트에 복사하지 않고 ref만 연결</p>
      </div>
      {error ? <p className="px-3 pb-2 text-[11px] text-red-300">{error}</p> : null}
      <div className="max-h-64 overflow-auto px-1 pb-2">
        {pools.map((pool) => {
          const items = byPool.get(pool.kind) ?? [];
          const isOpen = open[pool.kind] ?? false;
          return (
            <div key={pool.kind} className="mb-1">
              <button
                type="button"
                className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] text-zinc-300 hover:bg-white/5"
                onClick={() => setOpen((prev) => ({ ...prev, [pool.kind]: !isOpen }))}
              >
                <span>
                  {isOpen ? "▾" : "▸"} {pool.label}
                  {!pool.mvp ? <span className="ml-1 text-[9px] text-zinc-600">P{pool.phase}</span> : null}
                </span>
                <span className="text-[10px] text-zinc-600">{pool.mvp ? items.length : "—"}</span>
              </button>
              {isOpen && pool.mvp ? (
                <ul className="ml-2 border-l border-white/5 pl-2">
                  {items.length === 0 ? (
                    <li className="px-1 py-1 text-[10px] text-zinc-600">empty</li>
                  ) : (
                    items.map((item) => {
                      const key = `${item.pool}:${item.id}@${item.version}`;
                      const attached = attachedKeys.has(`${item.pool}:${item.id}`);
                      return (
                        <li key={key}>
                          <button
                            type="button"
                            onClick={() => onSelect(item)}
                            onDoubleClick={() => onAttach(item)}
                            className={`flex w-full flex-col rounded-md px-1.5 py-1 text-left ${
                              selectedKey === key ? "bg-violet-500/20 text-violet-100" : "text-zinc-400 hover:bg-white/5"
                            }`}
                          >
                            <span className="truncate text-[11px]">
                              {attached ? "● " : ""}
                              {item.name}
                            </span>
                            <span className="truncate text-[9px] text-zinc-600">
                              v{item.version} · {item.verificationStatus}
                            </span>
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              ) : null}
              {isOpen && !pool.mvp ? (
                <p className="ml-3 px-1 py-1 text-[10px] text-zinc-600">Phase {pool.phase} — catalog later</p>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="px-3 pb-2 text-[9px] leading-4 text-zinc-600">
        Double-click to attach ID@version (no copy). Hub owns the resource.
      </p>
    </div>
  );
}
