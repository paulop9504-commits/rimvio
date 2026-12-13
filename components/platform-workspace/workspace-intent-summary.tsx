"use client";

import type { WorkspaceIntentChip } from "@/lib/platform-workspace";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

export type WorkspaceIntentSummaryProps = {
  readonly chips: readonly WorkspaceIntentChip[];
  readonly onChipAction?: (utterance: string) => void;
  readonly compact?: boolean;
  readonly className?: string;
};

export function WorkspaceIntentSummary({
  chips,
  onChipAction,
  compact = false,
  className,
}: WorkspaceIntentSummaryProps) {
  if (chips.length === 0) {
    return null;
  }

  return (
    <section
      className={cn(
        "shrink-0 border-b border-black/[0.06] bg-[#fafbfc]",
        compact ? "px-3 py-2" : "px-4 py-3",
        className,
      )}
      data-workspace-intent-summary
    >
      <p className="mb-2 text-[11px] font-semibold text-[#8b95a1]">
        {copy.globe.platformWorkspaceCurrentConditions}
      </p>
      <ul className="space-y-1.5">
        {chips.map((chip) => (
          <li key={chip.id}>
            <button
              type="button"
              className="group flex w-full items-start gap-2 rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-black/[0.03]"
              onClick={() => {
                const utterance =
                  chip.clearUtterance ?? chip.refineUtterance ?? null;
                if (utterance && onChipAction) {
                  onChipAction(utterance);
                }
              }}
            >
              <span className="mt-0.5 size-1.5 shrink-0 rounded-full bg-[#3182f6]" />
              <span className="min-w-0 flex-1 text-[12px] leading-snug text-[#4e5968]">
                <span className="font-medium text-[#191f28]">{chip.labelKo}</span>
                {": "}
                {chip.valueKo}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
