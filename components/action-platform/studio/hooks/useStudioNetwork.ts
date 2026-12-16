"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  networkApi,
  type DashboardPayload,
  type DisputesPayload,
  type MyPublication,
  type NetworkMe,
  type PayoutsPayload,
} from "@/components/action-platform/network/network-client";

/**
 * Studio-side view of the Action Network for the signed-in user: creator identity, own publications,
 * earnings and payouts. Every number comes from the server (ledger / usage tables); nothing is computed here.
 */
export function useStudioNetwork(projectId: string, active: boolean) {
  const [me, setMe] = useState<NetworkMe | null>(null);
  const [publications, setPublications] = useState<MyPublication[]>([]);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [payouts, setPayouts] = useState<PayoutsPayload | null>(null);
  const [disputes, setDisputes] = useState<DisputesPayload["disputes"]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const nextMe = await networkApi<NetworkMe & { ok: boolean }>("me");
      if (!mounted.current) return;
      setMe(nextMe);
      const [pubs, disp] = await Promise.all([
        networkApi<{ publications: MyPublication[] }>("publications"),
        networkApi<DisputesPayload>("disputes"),
      ]);
      setPublications(pubs.publications);
      setDisputes(disp.disputes);
      if (nextMe.creator) {
        const [board, pay] = await Promise.all([networkApi<DashboardPayload>("dashboard"), networkApi<PayoutsPayload>("payouts")]);
        if (!mounted.current) return;
        setDashboard(board);
        setPayouts(pay);
      } else {
        setDashboard(null);
        setPayouts(null);
      }
      setError(null);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "불러오지 못했습니다.");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    void refresh();
  }, [active, refresh, projectId]);

  const act = useCallback(
    async (label: string, work: () => Promise<unknown>) => {
      setBusy(label);
      setError(null);
      try {
        await work();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "요청 실패");
      } finally {
        await refresh();
        if (mounted.current) setBusy(null);
      }
    },
    [refresh],
  );

  const register = useCallback(
    (input: { kind: string; displayName: string; bio?: string }) =>
      act("register", () => networkApi("creators", { method: "POST", body: { ...input, acceptTerms: true } })),
    [act],
  );

  /** Submit this project's action.json, attach license + price, then validate. Each step is a separate, visible API call. */
  const submit = useCallback(
    (input: { license: { kind: string; termsText: string; commercialUse: boolean }; price: { amountMinor: number; minMinor: number; maxMinor: number; currency: string } | null }) =>
      act("submit", async () => {
        const created = await networkApi<{ publication: { id: string; actionId: string; version: string } }>("publications", { method: "POST", body: { projectId } });
        const { actionId, version, id } = created.publication;
        await networkApi("licenses", { method: "POST", body: { actionId, version, ...input.license } });
        if (input.price) await networkApi("prices", { method: "POST", body: { actionId, unit: "per_execution", ...input.price } });
        await networkApi(`publications/${id}/validate`, { method: "POST", body: {} });
      }),
    [act, projectId],
  );

  const step = useCallback(
    (id: string, action: "validate" | "verify" | "publish") => act(`${action}:${id}`, () => networkApi(`publications/${id}/${action}`, { method: "POST", body: {} })),
    [act],
  );

  const review = useCallback(
    (id: string, decision: "approve" | "reject", note: string) => act(`review:${id}`, () => networkApi(`publications/${id}/review`, { method: "POST", body: { decision, note } })),
    [act],
  );

  const requestPayout = useCallback(
    (input: { currency: string; mode: "simulated" | "live"; amountMinor?: number }) =>
      act("payout", () => networkApi("payouts", { method: "POST", body: { ...input, idempotencyKey: `ui-${crypto.randomUUID()}` } })),
    [act],
  );

  const fileDispute = useCallback(
    (input: { type: string; usageId?: string; actionId?: string; description: string }) => act("dispute", () => networkApi("disputes", { method: "POST", body: input })),
    [act],
  );

  return { me, publications, dashboard, payouts, disputes, loading, busy, error, refresh, register, submit, step, review, requestPayout, fileDispute };
}
