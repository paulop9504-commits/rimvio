/**
 * Platform Workspace Intent chips — Chat + State Bar share one SSOT.
 */
import assert from "node:assert/strict";
import { buildWorkspaceIntentChips } from "../lib/platform-workspace/workspace-intent-chips";
import type { ContextWorkspaceState } from "../lib/context-workspace/types";
import { emptyConstraintMemory } from "../lib/agent-policy/constraint-memory";

const base: Pick<
  ContextWorkspaceState,
  | "query"
  | "filter"
  | "constraintMemory"
  | "realityDraft"
  | "realityPlan"
  | "summaryKo"
> = {
  query: "오사카 난바 호텔",
  filter: {},
  constraintMemory: null,
  realityDraft: null,
  realityPlan: null,
  summaryKo: "",
};

{
  const chips = buildWorkspaceIntentChips(base);
  const region = chips.find((c) => c.id === "region");
  assert.ok(region);
  assert.equal(region.valueKo, "오사카 난바 호텔");
}

{
  const chips = buildWorkspaceIntentChips({
    ...base,
    constraintMemory: {
      ...emptyConstraintMemory(),
      destinationKo: "오사카",
      nearLabelKo: "난바",
      maxNightlyPriceKrw: 200_000,
      minRating: 4,
      sortBy: "rating",
      updatedAtIso: new Date().toISOString(),
    },
    realityDraft: {
      draftId: "d1",
      contextTitleKo: "오사카",
      destinationKo: "오사카",
      stayLabelKo: null,
      status: "prepared",
      days: [
        { day: 1, labelKo: "DAY 1", emoji: "", nodes: [], lineKo: "" },
        { day: 2, labelKo: "DAY 2", emoji: "", nodes: [], lineKo: "" },
        { day: 3, labelKo: "DAY 3", emoji: "", nodes: [], lineKo: "" },
        { day: 4, labelKo: "DAY 4", emoji: "", nodes: [], lineKo: "" },
        { day: 5, labelKo: "DAY 5", emoji: "", nodes: [], lineKo: "" },
      ],
      nodeIds: [],
      updatedAtIso: new Date().toISOString(),
    },
  });
  assert.equal(chips.find((c) => c.id === "region")?.valueKo, "난바 주변");
  assert.equal(chips.find((c) => c.id === "stay")?.valueKo, "4박 5일");
  assert.ok(chips.find((c) => c.id === "budget")?.valueKo.includes("만원"));
  assert.equal(chips.find((c) => c.id === "rating")?.valueKo, "4+");
  assert.equal(chips.find((c) => c.id === "sort")?.valueKo, "리뷰 좋은 순");
  assert.equal(chips.find((c) => c.id === "budget")?.clearUtterance, "가격은 상관없어");
}

console.log("✓ workspace intent chips");
