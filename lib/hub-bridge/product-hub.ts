import {
  createConnectedHubDraft,
  readConnectedHub,
  upsertConnectedHub,
} from "@/lib/hub/federation/hub-connection-registry";
import { resolveHubPublicOrigin } from "@/lib/hub-bridge/hub-origin";

export const RIMVIO_PRODUCT_HUB_ID = "hub.rimvio.product";

export function isRimvioProductHub(input: {
  readonly hubId?: string | null;
  readonly baseUrl?: string | null;
}): boolean {
  if (input.hubId === RIMVIO_PRODUCT_HUB_ID) return true;
  const url = input.baseUrl?.trim().toLowerCase() ?? "";
  if (!url) return false;
  return (
    url.includes("hub.rimvio.com") ||
    url.includes("rimvio-blank.vercel.app") ||
    url.includes("localhost:3001")
  );
}

export function shouldAutoConnectProductHub(): boolean {
  const flag = process.env.NEXT_PUBLIC_RIMVIO_HUB_AUTO_CONNECT?.trim();
  if (flag === "0" || flag === "false") return false;
  return true;
}

/** Register product Hub (hub.rimvio.com) as certified release origin (client SSOT). */
export function ensureDefaultProductHubConnected(): void {
  if (typeof window === "undefined") return;
  const existing = readConnectedHub(RIMVIO_PRODUCT_HUB_ID);
  const baseUrl = resolveHubPublicOrigin();
  if (existing?.baseUrl === baseUrl && existing.status === "healthy") return;

  const hub = createConnectedHubDraft({
    hubId: RIMVIO_PRODUCT_HUB_ID,
    label: "Rimvio Hub",
    baseUrl,
    trustLevel: "verified",
    authKind: "none",
  });
  upsertConnectedHub({
    ...hub,
    status: existing?.status === "healthy" ? "healthy" : "connected",
    detailKo: "Test Lab · 게시 · certified 실행",
    credentialRef: null,
  });
}
