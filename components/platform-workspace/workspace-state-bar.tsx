"use client";

import { SlidersHorizontal } from "lucide-react";
import type { WorkspaceIntentChip } from "@/lib/platform-workspace";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

export type WorkspaceStateBarProps = {
  readonly chips: readonly WorkspaceIntentChip[];
  readonly days?: readonly { day: number; labelKo?: string }[];
  readonly focusedDay?: number | null;
  readonly onDaySelect?: (day: number) => void;
  readonly onChipAction?: (utterance: string) => void;
  readonly onFilterClick?: () => void;
  readonly onViewSchedule?: () => void;
  readonly onFullMap?: () => void;
  /** Platform mock uses DAY 1…N uppercase tabs. */
  readonly platformStyle?: boolean;
  readonly className?: string;
};

export function WorkspaceStateBar({
  chips,
  days = [],
  focusedDay = null,
  onDaySelect,
  onChipAction,
  onFilterClick,
  onViewSchedule,
  onFullMap,
  platformStyle = false,
  className,
}: WorkspaceStateBarProps) {
  const dayLabel = platformStyle
    ? copy.globe.platformDayTabLabel
    : copy.globe.dayTabLabel;

  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-2 border-b border-black/[0.04] bg-white/95 px-3 py-2 backdrop-blur-md",
        className,
      )}
      data-workspace-state-bar
    >
      {days.length > 0 ? (
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {days.map((d) => {
              const active = focusedDay === d.day;
              return (
                <button
                  key={d.day}
                  type="button"
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold transition-colors",
                    platformStyle && "tracking-wide",
                    active
                      ? "bg-[#191f28] text-white"
                      : "bg-[#f2f4f6] text-[#191f28] hover:bg-[#e8ebee]",
                  )}
                  onClick={() => onDaySelect?.(d.day)}
                >
                  {d.labelKo ?? dayLabel(d.day)}
                </button>
              );
            })}
          </div>
          {platformStyle && (onViewSchedule || onFullMap) ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {onViewSchedule ? (
                <button
                  type="button"
                  className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#4e5968] ring-1 ring-black/[0.08] hover:bg-[#f7f8fa]"
                  onClick={onViewSchedule}
                >
                  {copy.globe.platformWorkspaceViewSchedule}
                </button>
              ) : null}
              {onFullMap ? (
                <button
                  type="button"
                  className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#4e5968] ring-1 ring-black/[0.08] hover:bg-[#f7f8fa]"
                  onClick={onFullMap}
                >
                  {copy.globe.platformWorkspaceFullMap}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="rounded-full bg-[#f2f4f6] px-2.5 py-1 text-[11px] font-medium text-[#191f28] ring-1 ring-black/[0.04] transition-colors hover:bg-[#e8ebee]"
            onClick={() => {
              const utterance =
                chip.clearUtterance ?? chip.refineUtterance ?? null;
              if (utterance && onChipAction) {
                onChipAction(utterance);
              }
            }}
          >
            {chip.valueKo}
          </button>
        ))}
        {onFilterClick ? (
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-[#8b95a1] ring-1 ring-black/[0.08] hover:bg-[#f7f8fa]"
            onClick={onFilterClick}
          >
            <SlidersHorizontal className="size-3" aria-hidden />
            {copy.globe.platformWorkspaceFilterChip}
          </button>
        ) : null}
      </div>
    </div>
  );
}
