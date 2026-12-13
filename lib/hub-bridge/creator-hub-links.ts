/**
 * Creator Hub (도메인 학습 · 시험 · 게시) — rimvio-agent-and-hub on hub.rimvio.com.
 * rimvio.com에서는 `/hub/creator/*` embed; Experience OS는 `/hub/create`.
 */

import { resolveHubPublicOrigin } from "@/lib/hub-bridge/hub-origin";

export type CreatorHubLink = {
  readonly id: string;
  /** Path on hub.rimvio.com */
  readonly path: string;
  readonly labelKo: string;
  /** Same-origin embed under rimvio.com */
  readonly embedHref: string;
};

export const CREATOR_HUB_LINKS: readonly CreatorHubLink[] = [
  { id: "creator", path: "/creator", labelKo: "만들기", embedHref: "/hub/creator" },
  { id: "learn", path: "/creator/learn", labelKo: "도메인 학습", embedHref: "/hub/creator/learn" },
  { id: "test", path: "/creator/test", labelKo: "시험", embedHref: "/hub/creator/test" },
  { id: "published", path: "/creator/published", labelKo: "게시함", embedHref: "/hub/creator/published" },
  { id: "registry", path: "/registry", labelKo: "자산·분류", embedHref: "/hub/creator/view/registry" },
  { id: "runs", path: "/runs", labelKo: "실행 기록", embedHref: "/hub/creator/view/runs" },
] as const;

export function resolveHubPathFromEmbedSegments(segments: readonly string[] | undefined): string {
  if (!segments?.length) {
    return "/creator";
  }
  if (segments[0] === "view") {
    const tail = segments.slice(1).join("/");
    return tail ? `/${tail}` : "/registry";
  }
  return `/creator/${segments.join("/")}`;
}

export function buildCreatorHubUrl(path: string): string {
  const origin = resolveHubPublicOrigin();
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${p}`;
}

export function buildCreatorHubHomeUrl(): string {
  return buildCreatorHubUrl("/creator");
}