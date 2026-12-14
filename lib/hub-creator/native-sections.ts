/** Local Creator Hub sections — no hub.rimvio.com iframe. */

export type CreatorNativeSection =
  | "home"
  | "learn"
  | "test"
  | "published"
  | "registry"
  | "runs";

export type CreatorNativeNavItem = {
  id: CreatorNativeSection;
  labelKo: string;
  href: string;
  description: string;
};

export const CREATOR_NATIVE_NAV: readonly CreatorNativeNavItem[] = [
  {
    id: "home",
    labelKo: "만들기",
    href: "/hub/creator",
    description: "로컬 자원 생성 · Studio · My Resources",
  },
  {
    id: "learn",
    labelKo: "도메인 학습",
    href: "/hub/creator/learn",
    description: "Ontology · Harness · Data — 로컬 학습 표면",
  },
  {
    id: "test",
    labelKo: "시험",
    href: "/hub/creator/test",
    description: "Validate · Preview — 게시 전 검증",
  },
  {
    id: "published",
    labelKo: "게시함",
    href: "/hub/creator/published",
    description: "published 상태 Hub 자원",
  },
  {
    id: "registry",
    labelKo: "자산·분류",
    href: "/hub/creator/view/registry",
    description: "Resource Pools 카탈로그",
  },
  {
    id: "runs",
    labelKo: "실행 기록",
    href: "/hub/creator/view/runs",
    description: "Composition · Action Evidence",
  },
] as const;

export function resolveCreatorNativeSection(
  segments: readonly string[] | undefined,
): CreatorNativeSection {
  if (!segments?.length) return "home";
  if (segments[0] === "learn") return "learn";
  if (segments[0] === "test") return "test";
  if (segments[0] === "published") return "published";
  if (segments[0] === "view") {
    if (segments[1] === "runs") return "runs";
    return "registry";
  }
  // Unknown path → home with honesty (do not iframe)
  return "home";
}
