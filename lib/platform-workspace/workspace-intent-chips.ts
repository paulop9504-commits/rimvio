/**
 * Shared Intent visualization — Chat + Workspace State Bar read the same chips.
 * @see Platform Workspace UX (Agent → Workspace → Detail → Transaction)
 */

import type { ContextWorkspaceState } from "@/lib/context-workspace/types";

export type WorkspaceIntentChipId =
  | "region"
  | "stay"
  | "guests"
  | "budget"
  | "rating"
  | "sort";

export type BuildWorkspaceIntentChipsOptions = {
  readonly guestCount?: number | null;
};

export type WorkspaceIntentChip = {
  readonly id: WorkspaceIntentChipId;
  readonly labelKo: string;
  readonly valueKo: string;
  /** NL to refine when chip tapped (optional). */
  readonly refineUtterance?: string;
  /** NL to clear this facet. */
  readonly clearUtterance?: string;
};

function formatBudgetKo(
  maxNightly: number | null | undefined,
  maxBand: number | null | undefined,
): string | null {
  if (maxNightly != null && maxNightly > 0) {
    const man = Math.round(maxNightly / 10_000);
    return man >= 1
      ? `${man.toLocaleString()}만원 이하`
      : `${maxNightly.toLocaleString()}원 이하`;
  }
  if (maxBand != null) {
    return `가격대 ${maxBand}`;
  }
  return null;
}

function nightsFromDraft(
  state: Pick<ContextWorkspaceState, "realityDraft" | "constraintMemory">,
): number | null {
  const days = state.realityDraft?.days?.length;
  if (days != null && days > 0) {
    return Math.max(1, days - 1);
  }
  return null;
}

/** Build chips from Workspace SSOT — same list for Chat panel + State bar. */
export function buildWorkspaceIntentChips(
  state: Pick<
    ContextWorkspaceState,
    | "query"
    | "filter"
    | "constraintMemory"
    | "realityDraft"
    | "realityPlan"
    | "summaryKo"
    | "domain"
  >,
  options?: BuildWorkspaceIntentChipsOptions,
): readonly WorkspaceIntentChip[] {
  const bag = state.constraintMemory;
  const chips: WorkspaceIntentChip[] = [];

  const region =
    bag?.nearLabelKo?.trim() ||
    bag?.destinationKo?.trim() ||
    state.realityDraft?.destinationKo?.trim() ||
    null;
  if (region) {
    chips.push({
      id: "region",
      labelKo: "지역",
      valueKo: `${region} 주변`,
      clearUtterance: "지역 조건 없애줘",
    });
  } else if (state.query?.trim()) {
    const q = state.query.trim().slice(0, 24);
    chips.push({
      id: "region",
      labelKo: "검색",
      valueKo: q,
    });
  }

  const stayLabel = state.realityDraft?.stayLabelKo?.trim();
  if (stayLabel) {
    chips.push({
      id: "stay",
      labelKo: "숙박",
      valueKo: stayLabel,
    });
  } else {
    const nights = nightsFromDraft(state);
    if (nights != null) {
      chips.push({
        id: "stay",
        labelKo: "숙박",
        valueKo: `${nights}박 ${nights + 1}일`,
      });
    }
  }

  const guestCount =
    options?.guestCount != null && options.guestCount > 0
      ? options.guestCount
      : state.domain === "lodging" || state.realityDraft?.stayLabelKo
        ? 2
        : null;
  if (guestCount != null) {
    chips.push({
      id: "guests",
      labelKo: "인원",
      valueKo: `성인 ${guestCount}명`,
      refineUtterance: "성인 3명으로 바꿔줘",
    });
  }

  const budget = formatBudgetKo(
    bag?.maxNightlyPriceKrw ?? null,
    bag?.maxPriceBand ?? state.filter.maxPriceBand ?? null,
  );
  if (budget) {
    chips.push({
      id: "budget",
      labelKo: "예산",
      valueKo: budget,
      clearUtterance: "가격은 상관없어",
    });
  }

  const minRating =
    bag?.minRating ?? state.filter.minRating ?? null;
  if (minRating != null && minRating > 0) {
    chips.push({
      id: "rating",
      labelKo: "평점",
      valueKo: `${minRating}+`,
      refineUtterance: "평점 4.5 이상으로 해줘",
      clearUtterance: "평점 조건 없애줘",
    });
  }

  const sort = bag?.sortBy;
  if (sort === "rating") {
    chips.push({
      id: "sort",
      labelKo: "정렬",
      valueKo: "리뷰 좋은 순",
    });
  } else if (sort === "value" || sort === "price") {
    chips.push({
      id: "sort",
      labelKo: "정렬",
      valueKo: sort === "price" ? "가격 낮은 순" : "가성비 순",
    });
  }

  return chips;
}
