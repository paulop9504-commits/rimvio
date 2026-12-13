"use client";

import type { RealityDraft } from "@/lib/context-workspace/reality-draft";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

export type WorkspaceItineraryStripProps = {
  readonly draft: RealityDraft;
  readonly focusedDay?: number | null;
  readonly onDaySelect?: (day: number) => void;
  readonly className?: string;
};

export function WorkspaceItineraryStrip({
  draft,
  focusedDay = null,
  onDaySelect,
  className,
}: WorkspaceItineraryStripProps) {
  if (draft.days.length === 0) return null;

  return (
    <div
      className={cn(
        "shrink-0 border-t border-black/[0.06] bg-white/95 px-3 py-2 backdrop-blur-md",
        className,
      )}
      data-workspace-itinerary-strip
    >
      <div className="flex gap-2 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {draft.days.map((day) => {
          const active = focusedDay === day.day;
          const summary =
            day.lineKo?.trim() ||
            (day.nodes.length > 0
              ? day.nodes.map((n) => n.title).join(" · ")
              : copy.globe.platformWorkspaceItineraryAccommodationTbd);
          return (
            <button
              key={day.day}
              type="button"
              className={cn(
                "flex min-w-[140px] max-w-[200px] shrink-0 flex-col rounded-xl px-2.5 py-2 text-left transition-colors",
                active
                  ? "bg-[#e8f3ff] ring-1 ring-[#3182f6]/25"
                  : "bg-[#f7f8fa] hover:bg-[#f2f4f6]",
              )}
              onClick={() => onDaySelect?.(day.day)}
            >
              <span className="text-[10px] font-bold uppercase tracking-wide text-[#8b95a1]">
                {copy.globe.platformDayTabLabel(day.day)}
              </span>
              <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#191f28]">
                {summary}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
