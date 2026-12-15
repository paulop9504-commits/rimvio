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
const POINTS_AT_RESULT = /그\s*(파일|결과|그림)|방금\s*(파일|결과|그림)|이\s*결과|이전\s*(파일|결과)|그걸로|그거로/;

export type AgentFollow = "fresh" | "continue" | "show" | "next";

export type AgentThreadArtifact = { executionId: string; fileName: string; href: string };

export type AgentThreadTurn = {
  utterance: string;
  composed: string;
  /** The Hub request this turn belongs to. Refinements do not replace it. */
  goal: string;
  /** Short edits applied to the goal. The executed text is goal plus these. */
  refinements: string[];
  continued: boolean;
  follow: AgentFollow;
  /** Result file the next Hub action should read. */
  source: AgentThreadArtifact | null;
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

const UTTERANCE_LIMIT = 240;

function fitContinuation(goal: string, refinements: string[]): { text: string; refinements: string[] } {
  const base = goal.replace(/\s+/g, " ").trim();
  const kept = refinements.map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean);
  const join = (items: string[]) => [base, ...items].join(" ").trim();
  while (kept.length > 0 && join(kept).length > UTTERANCE_LIMIT) kept.shift();
  if (base.length > UTTERANCE_LIMIT) return { text: base.slice(0, UTTERANCE_LIMIT), refinements: [] };
  return { text: join(kept), refinements: kept };
}

export function planProductFollow(input: {
  utterance: string;
  goal: string | null;
  refinements?: string[];
  hasArtifact: boolean;
}): { utterance: string; goal: string; refinements: string[]; continued: boolean; follow: AgentFollow } {
  const text = input.utterance.trim();
  const goal = input.goal?.trim() ?? "";
  const refinements = [...(input.refinements ?? [])];
  if (!goal) return { utterance: text, goal: text, refinements: [], continued: false, follow: "fresh" };
  const namesProduct = FRESH.test(text);
  const pointsAtResult = POINTS_AT_RESULT.test(text);
  if (SHOW.test(text) && !namesProduct) {
    return { utterance: text, goal, refinements, continued: true, follow: "show" };
  }
  if (pointsAtResult && namesProduct) {
    return { utterance: text, goal: text, refinements: [], continued: true, follow: input.hasArtifact ? "next" : "fresh" };
  }
  const shortRefine = text.length <= 40 && REFINE.test(text);
  if (FOLLOW.test(text) || shortRefine) {
    const fitted = fitContinuation(goal, [...refinements, text]);
    return {
      utterance: fitted.text,
      goal,
      refinements: fitted.refinements,
      continued: true,
      follow: "continue",
    };
  }
  return { utterance: text, goal: text, refinements: [], continued: false, follow: "fresh" };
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
    const fitted = fitContinuation(prior, [text]);
    return { utterance: fitted.text, continued: true, follow: "continue" };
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
  const goal = previous?.goal || previous?.composed || previous?.utterance || null;
  const remembered = [...thread.turns].reverse().find((turn) => turn.artifact)?.artifact ?? null;
  const composed = input.repeatLast && previous
    ? {
        utterance: previous.composed || previous.utterance,
        goal: goal || previous.utterance,
        refinements: previous.refinements ?? [],
        continued: true,
        follow: "continue" as const,
      }
    : planProductFollow({
        utterance: input.utterance,
        goal,
        refinements: previous?.refinements,
        hasArtifact: Boolean(remembered),
      });
  const follow = composed.follow === "show" && !remembered ? "continue" : composed.follow === "next" && !remembered ? "fresh" : composed.follow;
  const run =
    follow === "show" && remembered
      ? replayRun(input.utterance.trim(), remembered)
      : await runProductAgent(follow === "show" ? goal ?? composed.utterance : composed.utterance, {
          ...input.options,
          actorId,
        });
  const finished =
    follow === "next" && remembered
      ? {
          ...run,
          phases: [
            { id: "source", label: "이전 결과", status: "done" as const, detail: remembered.fileName },
            ...run.phases,
          ],
          message: `이전 결과 ${remembered.fileName}를 두고 다음 작업을 실행했습니다. ${run.message}`.trim(),
        }
      : run;
  const artifact = finished.artifacts[0] ?? (follow === "fresh" || follow === "next" ? null : remembered);
  thread.turns.push({
    utterance: input.utterance.trim(),
    composed: follow === "show" ? previous?.composed ?? composed.utterance : composed.utterance,
    goal: composed.goal,
    refinements: composed.refinements,
    continued: composed.continued,
    follow,
    source: follow === "next" ? remembered : previous?.source ?? null,
    runId: run.id,
    actionIds: run.plan.map((item) => item.actionId),
    status: run.status,
    message: finished.message,
    artifact: artifact ? { executionId: artifact.executionId, fileName: artifact.fileName, href: artifact.href } : null,
    at: new Date().toISOString(),
  });
  thread.turns = thread.turns.slice(-20);
  thread.updatedAt = new Date().toISOString();
  await writeJson(threadPath(thread.id), thread);
  return { thread, run: finished, continued: thread.turns.at(-1)?.continued ?? false, follow: thread.turns.at(-1)?.follow ?? "fresh" };
}
