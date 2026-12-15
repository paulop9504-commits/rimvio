/**
 * Product-agent thread. A later message can continue the previous Hub action.
 * Studio coding stays on its own path.
 */
import path from "node:path";
import { newId, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { runProductAgent, type ProductAgentOptions } from "@/lib/action-platform/agent";
import type { ProductAgentRun } from "@/lib/action-platform/types";

const FOLLOW = /^(이어서|계속|다시|그거|그걸|같은 거|방금|한\s*번 더|한번 더)/;
const REFINE = /빨강|빨간|파란|노란|초록|검정|흰색|크게|작게|다시|이어서|계속|그거|그걸/;
const FRESH = /그림판|엑셀|검색|예약|보고서/;
const SHOW = /보여|열어\s*줘|그\s*파일|방금\s*(결과|그림|파일)|결과\s*보/;

export type AgentFollow = "fresh" | "continue" | "show";

export type AgentThreadArtifact = { executionId: string; fileName: string; href: string };

export type AgentThreadTurn = {
  utterance: string;
  composed: string;
  continued: boolean;
  follow: AgentFollow;
  runId: string;
  actionIds: string[];
  status: string;
  message: string;
  artifact: AgentThreadArtifact | null;
  at: string;
};

export type AgentThread = {
  id: string;
  actorId: string;
  title: string;
  turns: AgentThreadTurn[];
  createdAt: string;
  updatedAt: string;
};

function usableId(id: string | null | undefined): string | null {
  if (!id) return null;
  try {
    return safeSegment(id);
  } catch {
    return null;
  }
}

function threadPath(id: string): string {
  return path.join(platformRoot(), "agent-threads", `${safeSegment(id)}.json`);
}

export function composeProductContinuation(
  utterance: string,
  priorUtterance: string | null,
): { utterance: string; continued: boolean; follow: AgentFollow } {
  const text = utterance.trim();
  const prior = priorUtterance?.trim() ?? "";
  if (!prior) return { utterance: text, continued: false, follow: "fresh" };
  if (SHOW.test(text) && !FRESH.test(text)) return { utterance: text, continued: true, follow: "show" };
  if (FRESH.test(text) && !FOLLOW.test(text)) return { utterance: text, continued: false, follow: "fresh" };
  const shortRefine = text.length <= 40 && REFINE.test(text);
  if (FOLLOW.test(text) || shortRefine) {
    return { utterance: `${prior} ${text}`.replace(/\s+/g, " "), continued: true, follow: "continue" };
  }
  return { utterance: text, continued: false, follow: "fresh" };
}

function replayRun(utterance: string, artifact: AgentThreadArtifact): ProductAgentRun {
  return {
    id: newId("run"),
    utterance,
    status: "succeeded",
    dataMode: "none",
    executionMode: "none",
    phases: [{ id: "recall", label: "결과", status: "done", detail: "이전 결과를 다시 열었습니다." }],
    plan: [],
    executions: [],
    artifacts: [artifact],
    evidenceIds: [],
    spineEntered: false,
    message: "이전 결과를 다시 열었습니다.",
  };
}

export async function loadAgentThread(id: string): Promise<AgentThread | null> {
  return readJson<AgentThread>(threadPath(id));
}

export async function runProductAgentTurn(input: {
  utterance: string;
  threadId?: string | null;
  actorId?: string;
  options?: ProductAgentOptions;
  /** Run the stored request again. Do not append the same follow-up a second time. */
  repeatLast?: boolean;
}): Promise<{ thread: AgentThread; run: ProductAgentRun; continued: boolean; follow: AgentFollow }> {
  const actorId = input.actorId ?? input.options?.actorId ?? "guest";
  const requestedId = usableId(input.threadId);
  const existing = requestedId ? await loadAgentThread(requestedId) : null;
  const now = new Date().toISOString();
  const thread: AgentThread = existing ?? {
    id: requestedId ?? newId("thr"),
    actorId,
    title: input.utterance.trim().replace(/\s+/g, " ").slice(0, 18),
    turns: [],
    createdAt: now,
    updatedAt: now,
  };
  const previous = thread.turns.at(-1) ?? null;
  const prior = previous?.composed ?? previous?.utterance ?? null;
  const composed = input.repeatLast && previous
    ? { utterance: previous.composed || previous.utterance, continued: true, follow: "continue" as const }
    : composeProductContinuation(input.utterance, prior);
  const remembered = [...thread.turns].reverse().find((turn) => turn.artifact)?.artifact ?? null;
  const run =
    composed.follow === "show" && remembered
      ? replayRun(input.utterance.trim(), remembered)
      : await runProductAgent(composed.follow === "show" ? prior ?? composed.utterance : composed.utterance, {
          ...input.options,
          actorId,
        });
  const artifact = run.artifacts[0] ?? (composed.follow === "fresh" ? null : remembered);
  thread.turns.push({
    utterance: input.utterance.trim(),
    composed: composed.follow === "show" ? previous?.composed ?? composed.utterance : composed.utterance,
    continued: composed.continued,
    follow: composed.follow === "show" && !remembered ? "continue" : composed.follow,
    runId: run.id,
    actionIds: run.plan.map((item) => item.actionId),
    status: run.status,
    message: run.message,
    artifact: artifact ? { executionId: artifact.executionId, fileName: artifact.fileName, href: artifact.href } : null,
    at: new Date().toISOString(),
  });
  thread.turns = thread.turns.slice(-20);
  thread.updatedAt = new Date().toISOString();
  await writeJson(threadPath(thread.id), thread);
  return { thread, run, continued: thread.turns.at(-1)?.continued ?? false, follow: thread.turns.at(-1)?.follow ?? "fresh" };
}
