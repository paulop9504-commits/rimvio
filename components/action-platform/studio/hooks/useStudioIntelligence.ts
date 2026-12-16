"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CompositionSummary } from "@/lib/action-platform/action-composition/summary";
import type { KnowledgeSummary } from "@/lib/action-platform/knowledge-learning/summary";

export type GovernanceRow = {
  actionId: string;
  name: string;
  version: string;
  governed: boolean;
  state: string | null;
  allowedNext: string[];
  distribution: { allow: boolean; reason: string } | null;
  securityVerdict: string | null;
  securityFindings: number;
  trustScore: number | null;
  safetyCertificate: false;
  trustReasons: string[];
  quality: Record<string, number> | null;
  analytics: { mockRuns: number; realRuns: number; realSuccesses: number; sampleSize: number } | null;
  incidents: number;
  history: Array<{ at: string; state: string; reason: string; actor: string }>;
};

export type KnowledgeSourceChoice = "nl_description" | "document" | "code" | "sample_data";

type Envelope = { ok?: boolean; message?: string };

const IN_FLIGHT_QUEUE = new Set(["queued", "claimed", "running"]);

async function request<T extends Envelope>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  let body: T;
  try {
    body = (await response.json()) as T;
  } catch {
    throw new Error(`서버 응답을 읽을 수 없습니다 (${response.status}).`);
  }
  if (!response.ok || body.ok === false) throw new Error(body.message ?? `요청 실패 (${response.status})`);
  return body;
}

function post(body: unknown): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

/**
 * Phase 11–13 surface state. Every mutation returns immediately from the API (enqueue / human decision);
 * progress arrives by polling the same queue the coding Agent uses.
 */
export function useStudioIntelligence(projectId: string, active: boolean) {
  const base = `/api/platform/studio/projects/${projectId}`;
  const [knowledge, setKnowledge] = useState<KnowledgeSummary[]>([]);
  const [runs, setRuns] = useState<CompositionSummary[]>([]);
  const [governance, setGovernance] = useState<GovernanceRow[]>([]);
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
      const [k, c, g] = await Promise.all([
        request<Envelope & { knowledge: KnowledgeSummary[] }>(`${base}/knowledge`),
        request<Envelope & { runs: CompositionSummary[] }>(`${base}/composition`),
        request<Envelope & { actions: GovernanceRow[] }>("/api/platform/studio/governance"),
      ]);
      if (!mounted.current) return;
      setKnowledge(k.knowledge);
      setRuns(c.runs);
      setGovernance(g.actions);
      setError(null);
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : "불러오지 못했습니다.");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    if (!active) return;
    setLoading(true);
    void refresh();
  }, [active, refresh]);

  const inFlight =
    knowledge.some((row) => row.queueStatus !== null && IN_FLIGHT_QUEUE.has(row.queueStatus)) ||
    runs.some((row) => row.queueStatus !== null && IN_FLIGHT_QUEUE.has(row.queueStatus));

  useEffect(() => {
    if (!active || !inFlight) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [active, inFlight, refresh]);

  const run = useCallback(
    async (label: string, work: () => Promise<unknown>) => {
      setBusy(label);
      setError(null);
      try {
        await work();
        await refresh();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "요청 실패");
        await refresh();
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [refresh],
  );

  const startKnowledge = useCallback(
    (input: { title: string; kind: KnowledgeSourceChoice; body: string; allowRealRuntimeTest: boolean }) =>
      run("knowledge:create", () =>
        request(
          `${base}/knowledge`,
          post({
            title: input.title,
            allowRealRuntimeTest: input.allowRealRuntimeTest,
            inputs: [{ kind: input.kind, title: input.title, body: input.body }],
          }),
        ),
      ),
    [base, run],
  );

  const controlKnowledge = useCallback(
    (id: string, action: "approve" | "reject" | "publish" | "cancel", note?: string) =>
      run(`knowledge:${action}`, () => request(`${base}/knowledge/${id}`, post({ action, note }))),
    [base, run],
  );

  const startComposition = useCallback(
    (input: { goal: string; execute: boolean }) =>
      run("composition:create", () => request(`${base}/composition`, post(input))),
    [base, run],
  );

  const controlComposition = useCallback(
    (id: string, action: "approve" | "clarify" | "cancel", answers?: string, expectedPricePlans?: Record<string, string | null>) =>
      run(`composition:${action}`, () => request(`${base}/composition/${id}`, post({ action, answers, expectedPricePlans }))),
    [base, run],
  );

  const transitionGovernance = useCallback(
    (input: { actionId: string; version: string; next: string; reason: string }) =>
      run("governance:transition", () => request("/api/platform/studio/governance", post(input))),
    [run],
  );

  return {
    knowledge,
    runs,
    governance,
    loading,
    busy,
    error,
    polling: inFlight,
    refresh,
    startKnowledge,
    controlKnowledge,
    startComposition,
    controlComposition,
    transitionGovernance,
  };
}
