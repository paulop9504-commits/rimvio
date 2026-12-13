"use client";

import type { StudioWorkspaceTab } from "@/components/action-platform/studio/types/studio-ui";

const TABS: Array<{ id: StudioWorkspaceTab; label: string }> = [
  { id: "data", label: "Data" },
  { id: "schema", label: "Schema" },
  { id: "ontology", label: "Ontology" },
  { id: "formula", label: "Formula" },
  { id: "simulation", label: "Simulation" },
  { id: "action", label: "Action" },
  { id: "composer", label: "Composer" },
];

export function StudioWorkspaceNav({
  active,
  onChange,
  ontologyName,
  ontologyVersion,
  verified,
}: {
  active: StudioWorkspaceTab;
  onChange: (tab: StudioWorkspaceTab) => void;
  ontologyName?: string;
  ontologyVersion?: string;
  verified?: boolean;
}) {
  return (
    <header className="flex shrink-0 flex-col border-b border-white/10 bg-[#0c0c10]">
      <nav className="flex items-center gap-1 overflow-x-auto px-3 py-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${
              active === tab.id
                ? "bg-white/10 text-white"
                : "text-zinc-500 hover:bg-white/5 hover:text-zinc-300"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      {active === "ontology" && ontologyName ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/5 px-3 py-2 text-[11px]">
          <span className="font-medium text-zinc-200">{ontologyName}</span>
          {ontologyVersion ? <span className="text-zinc-500">v{ontologyVersion}</span> : null}
          {verified ? (
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-emerald-300">Verified</span>
          ) : (
            <span className="rounded-full bg-zinc-700/50 px-2 py-0.5 text-zinc-500">Draft</span>
          )}
        </div>
      ) : null}
    </header>
  );
}