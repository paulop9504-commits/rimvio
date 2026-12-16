import type { CreatorDashboard } from "@/lib/action-platform/action-network/dashboard";
import type { DisputeView } from "@/lib/action-platform/action-network/disputes";
import type { CreatorBalances } from "@/lib/action-platform/action-network/revenue";
import type { PayoutEligibility } from "@/lib/action-platform/action-network/payout";
import type { CreatorRecord, PayoutRecord, PublicationRecord, SettlementRecord } from "@/lib/action-platform/action-network/types";

export type ProviderStatus = { mode: "simulated" | "not_connected" | "live"; id: string; label: string; realMoney: boolean };

export type NetworkMe = {
  userId: string;
  roles: string[];
  creator: CreatorRecord | null;
  provider: ProviderStatus;
  creatorTerms: { version: string; hash: string; text: string };
};

export type Listing = {
  actionId: string;
  version: string;
  publishedAt: string | null;
  creator: { id: string; kind: string; displayName: string; bio: string; links: string[]; since: string } | null;
  summary: { name?: string; description?: string; category?: string; tags?: string[]; permissions?: Array<{ label: string; risk: string }> };
  license: { id: string; kind: string; commercialUse: boolean; redistribution: boolean; modification: boolean; scope: string; validUntil: string | null; termsText?: string; accepted: boolean } | null;
  price: { free: boolean; display: string; currency: string | null; minMinor: number; maxMinor: number } | null;
  trust: { score: number; note: string; safetyCertificate: false; sampleSize: number } | null;
  security: { verdict: string | null; governanceState: string | null };
  verification: { verified: boolean; executionId: string | null };
  versions: Array<{ version: string; publishedAt: string | null; state: string }>;
  access: { allowed: boolean; code?: string; reason?: string };
  provider: ProviderStatus;
  priceHistory?: Array<{ version: number; amountMinor: number; effectiveFrom: string }>;
};

export type MyPublication = Omit<PublicationRecord, "manifest"> & { summary: Listing["summary"] };

export type DashboardPayload = {
  dashboard: CreatorDashboard;
  balances: CreatorBalances | null;
  settlements: SettlementRecord[];
  provider: ProviderStatus;
};

export type PayoutsPayload = { payouts: PayoutRecord[]; eligibility: PayoutEligibility | null; provider: ProviderStatus };
export type DisputesPayload = { disputes: DisputeView[] };

export class NetworkApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
  }
}

export async function networkApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(`/api/platform/network/${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body === undefined ? undefined : { "content-type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  let json: { ok?: boolean; message?: string; code?: string } & Record<string, unknown>;
  try {
    json = (await response.json()) as typeof json;
  } catch {
    throw new NetworkApiError(`서버 응답을 읽을 수 없습니다 (${response.status}).`, response.status, null);
  }
  if (!response.ok || json.ok === false) {
    const message = response.status === 401 ? "로그인이 필요합니다." : (json.message ?? `요청 실패 (${response.status})`);
    throw new NetworkApiError(message, response.status, json.code ?? null);
  }
  return json as unknown as T;
}
