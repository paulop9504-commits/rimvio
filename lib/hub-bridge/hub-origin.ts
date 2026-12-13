/**
 * Product Hub origin — Creator / Test Lab / Publish on hub.rimvio.com.
 * Main Agent (rimvio.com) reaches Hub APIs via hub-bridge (server proxy).
 */

import { RIMVIO_HUB_PUBLIC_ORIGIN } from "@/lib/product/public-surfaces";

export const DEFAULT_RIMVIO_HUB_PUBLIC_ORIGIN = RIMVIO_HUB_PUBLIC_ORIGIN;

export function resolveHubPublicOrigin(): string {
  const fromEnv =
    process.env.NEXT_PUBLIC_RIMVIO_HUB_URL?.trim() ||
    process.env.NEXT_PUBLIC_RIMVIO_HUB_ORIGIN?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  return DEFAULT_RIMVIO_HUB_PUBLIC_ORIGIN;
}

/** Server-side fetch to Hub (may differ from public CDN in preview). */
export function resolveHubServerOrigin(): string {
  const internal = process.env.RIMVIO_HUB_URL?.trim();
  if (internal) return internal.replace(/\/$/, "");
  return resolveHubPublicOrigin();
}

export function buildHubWorkspaceDeepLink(releasePackageId: string): string {
  const origin = resolveHubPublicOrigin();
  const id = releasePackageId.trim();
  if (!id) return `${origin}/workspace`;
  return `${origin}/workspace?releasePackageId=${encodeURIComponent(id)}`;
}

export function buildHubCreatorPipelineLink(domainId?: string | null): string {
  const origin = resolveHubPublicOrigin();
  const d = domainId?.trim();
  if (!d) return `${origin}/creator`;
  return `${origin}/creator?domain=${encodeURIComponent(d)}`;
}
