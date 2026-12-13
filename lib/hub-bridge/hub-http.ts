import type { HubBridgeBody } from "@/lib/hub-bridge/contracts/api-body";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { resolveHubServerOrigin } from "@/lib/hub-bridge/hub-origin";

export type HubHttpResult<T> =
  | { readonly ok: true; readonly status: number; readonly body: HubBridgeBody<T> }
  | { readonly ok: false; readonly status: number; readonly message: string };

function hubAuthHeaders(): HeadersInit {
  const token = process.env.RIMVIO_HUB_API_TOKEN?.trim();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

/** Server → Hub API (direct). Browser should use `/api/hub-bridge/*` instead. */
export async function fetchHubApiDirect<T>(
  hubApiPath: string,
  init?: RequestInit,
): Promise<HubHttpResult<T>> {
  const path = hubApiPath.startsWith("/") ? hubApiPath : `/${hubApiPath}`;
  const url = `${resolveHubServerOrigin()}${path}`;
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: "application/json",
        ...hubAuthHeaders(),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
    const text = await res.text();
    let body: HubBridgeBody<T>;
    try {
      body = JSON.parse(text) as HubBridgeBody<T>;
    } catch {
      return {
        ok: false,
        status: res.status,
        message: `Hub 응답 파싱 실패 (${res.status})`,
      };
    }
    if (!res.ok) {
      const message = !isHubBridgeOk(body) ? body.message : `Hub HTTP ${res.status}`;
      return { ok: false, status: res.status, message };
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      message: err instanceof Error ? err.message : "hub_unreachable",
    };
  }
}

/** Same-origin bridge (client or server in Next app). */
export async function fetchHubBridge<T>(
  bridgePath: string,
  init?: RequestInit,
): Promise<HubHttpResult<T>> {
  const path = bridgePath.startsWith("/") ? bridgePath : `/${bridgePath}`;
  try {
    const res = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
      credentials: "include",
    });
    const body = (await res.json()) as HubBridgeBody<T>;
    if (!res.ok) {
      const message = !isHubBridgeOk(body) ? body.message : `Hub bridge HTTP ${res.status}`;
      return { ok: false, status: res.status, message };
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      message: err instanceof Error ? err.message : "hub_bridge_unreachable",
    };
  }
}
