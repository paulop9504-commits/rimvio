/**
 * Creator Hub nav — local `/hub/creator/*` native surfaces (no iframe).
 * External hub.rimvio.com URLs remain available as optional deep links only.
 */

import { CREATOR_NATIVE_NAV } from "@/lib/hub-creator/native-sections";
import { resolveHubPublicOrigin } from "@/lib/hub-bridge/hub-origin";

export type CreatorHubLink = {
  readonly id: string;
  /** Legacy path on hub.rimvio.com (optional external) */
  readonly path: string;
  readonly labelKo: string;
  /** Same-origin native route under rimvio.com */
  readonly embedHref: string;
};

export const CREATOR_HUB_LINKS: readonly CreatorHubLink[] = CREATOR_NATIVE_NAV.map((row) => ({
  id: row.id,
  path:
    row.id === "registry"
      ? "/registry"
      : row.id === "runs"
        ? "/runs"
        : row.id === "home"
          ? "/creator"
          : `/creator/${row.id}`,
  labelKo: row.labelKo,
  embedHref: row.href,
}));

export function resolveHubPathFromEmbedSegments(segments: readonly string[] | undefined): string {
  if (!segments?.length) return "/creator";
  if (segments[0] === "view") {
    const tail = segments.slice(1).join("/");
    return tail ? `/${tail}` : "/registry";
  }
  return `/creator/${segments.join("/")}`;
}

/** Optional external URL — do not use as primary UI (iframe removed). */
export function buildCreatorHubUrl(path: string): string {
  const origin = resolveHubPublicOrigin();
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${p}`;
}

export function buildCreatorHubHomeUrl(): string {
  return buildCreatorHubUrl("/creator");
}
