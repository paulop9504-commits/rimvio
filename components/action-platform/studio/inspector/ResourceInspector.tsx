"use client";

import type { ResourcePassport } from "@/lib/resource-pools/types";

export function ResourceInspector({
  resource,
  attached,
  onAttach,
  onDetach,
}: {
  resource: ResourcePassport | null;
  attached: boolean;
  onAttach: () => void;
  onDetach: () => void;
}) {
  if (!resource) {
    return (
      <div className="border-b border-white/10 p-3">
        <p className="text-xs font-medium text-zinc-400">Resource Details</p>
        <p className="mt-2 text-[11px] text-zinc-600">Select a Resource Pool item to inspect.</p>
      </div>
    );
  }

  return (
    <div className="border-b border-white/10 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-zinc-100">{resource.name}</p>
          <p className="mt-0.5 text-[10px] text-zinc-500">
            {resource.pool}:{resource.id}@{resource.version}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
            resource.verificationStatus === "trusted" || resource.verificationStatus === "verified"
              ? "bg-emerald-500/20 text-emerald-200"
              : "bg-amber-500/20 text-amber-100"
          }`}
        >
          {resource.verificationStatus}
        </span>
      </div>
      <dl className="mt-3 space-y-1 text-[11px] text-zinc-400">
        <div className="flex justify-between gap-2">
          <dt>Source</dt>
          <dd className="truncate text-zinc-200">{resource.source ?? "—"}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Owner</dt>
          <dd className="truncate text-zinc-200">{resource.providerId}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>License</dt>
          <dd className="truncate text-zinc-200">{resource.license}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Usage</dt>
          <dd className="text-zinc-200">{resource.usageCount}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[11px] leading-4 text-zinc-400">{resource.description}</p>
      {resource.related && resource.related.length > 0 ? (
        <div className="mt-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Related</p>
          <ul className="mt-1 space-y-1 text-[11px] text-zinc-400">
            {resource.related.map((row) => (
              <li key={`${row.pool}:${row.id}@${row.version}`}>
                {row.label ?? row.id} · {row.pool}@{row.version}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-3 flex gap-2">
        {attached ? (
          <button
            type="button"
            onClick={onDetach}
            className="rounded-full border border-white/15 px-3 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
          >
            Detach
          </button>
        ) : (
          <button
            type="button"
            onClick={onAttach}
            className="rounded-full bg-violet-500 px-3 py-1 text-[11px] text-white hover:bg-violet-400"
          >
            Attach to project
          </button>
        )}
      </div>
    </div>
  );
}
