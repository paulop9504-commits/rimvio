"use client";

import { useState } from "react";
import { useStudioIntelligence } from "@/components/action-platform/studio/hooks/useStudioIntelligence";
import { useStudioNetwork } from "@/components/action-platform/studio/hooks/useStudioNetwork";
import { NetworkTab } from "@/components/action-platform/studio/intelligence/NetworkTab";
import { CompositionTab } from "@/components/action-platform/studio/intelligence/CompositionTab";
import { KnowledgeTab } from "@/components/action-platform/studio/intelligence/KnowledgeTab";
import { TrustTab } from "@/components/action-platform/studio/intelligence/TrustTab";
import { ErrorLine } from "@/components/action-platform/studio/intelligence/ui";

type TabId = "knowledge" | "composition" | "trust" | "network";

const TABS: Array<[TabId, string]> = [
  ["knowledge", "학습"],
  ["composition", "조합"],
  ["trust", "신뢰"],
  ["network", "네트워크"],
];

/**
 * Phase 11–13 in one panel: knowledge → Action learning, goal → multi-Action composition,
 * trust → governance. Same queue and Evidence as the coding Agent; nothing here runs inline.
 */
export function StudioIntelligencePanel({ projectId, active }: { projectId: string; active: boolean }) {
  const [tab, setTab] = useState<TabId>("knowledge");
  const intel = useStudioIntelligence(projectId, active);
  const net = useStudioNetwork(projectId, active && tab === "network");

  return (
    <section className="flex h-full min-h-0 w-full flex-col bg-[#0e0e13]">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 p-2">
        <div className="flex gap-1">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-full px-2.5 py-1 text-[10px] ${tab === id ? "bg-violet-500 text-white" : "bg-white/5 text-zinc-400"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-[10px] text-zinc-500">
          {intel.polling ? <span className="text-violet-200">진행 중…</span> : null}
          <button type="button" onClick={() => void intel.refresh()} className="hover:text-zinc-300">
            새로고침
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-3">
        <ErrorLine message={intel.error} />
        {tab === "knowledge" ? (
          <KnowledgeTab
            rows={intel.knowledge}
            loading={intel.loading}
            busy={intel.busy}
            onStart={(input) => void intel.startKnowledge(input)}
            onControl={(id, action, note) => void intel.controlKnowledge(id, action, note)}
          />
        ) : null}
        {tab === "composition" ? (
          <CompositionTab
            runs={intel.runs}
            loading={intel.loading}
            busy={intel.busy}
            onStart={(input) => void intel.startComposition(input)}
            onControl={(id, action, answers, pins) => void intel.controlComposition(id, action, answers, pins)}
          />
        ) : null}
        {tab === "network" ? <NetworkTab net={net} /> : null}
        {tab === "trust" ? (
          <TrustTab
            rows={intel.governance}
            loading={intel.loading}
            busy={intel.busy}
            onTransition={(input) => void intel.transitionGovernance(input)}
          />
        ) : null}
      </div>
    </section>
  );
}
