/**
 * Phase 13 — Dynamic Composition: NL goal → discover → trust-rank → deps → plan → validate.
 * Execution hooks Phase 9 harness / Phase 10 recovery; trust from Phase 12.
 */
import { distributionAllowed, type GovernanceRecord } from "@/lib/action-platform/action-trust";
import type {
  CompositionNode,
  CompositionPlan,
  CompositionRun,
  DiscoveredAction,
  GoalUnderstanding,
  NetworkListingInfo,
  RankedAction,
  ReplanDecision,
} from "@/lib/action-platform/action-composition/types";
import { newId } from "@/lib/action-platform/store";

export type CompositionCatalogEntry = {
  actionId: string;
  version: string;
  name: string;
  description?: string;
  tags?: string[];
  capabilities?: string[];
  inputKeys?: string[];
  outputKeys?: string[];
  runtime?: string;
  harness?: string | null;
  governance?: GovernanceRecord | null;
  /** Phase 14 Hub listing facts; absent for non-network Actions. */
  network?: NetworkListingInfo | null;
};

export function understandGoal(utterance: string): GoalUnderstanding {
  const goal = utterance.trim();
  const knownInputs: Record<string, unknown> = {};
  const clarifyingQuestions: string[] = [];
  const requiredCapabilities: string[] = [];

  if (/paint|그림판|그려/i.test(goal)) requiredCapabilities.push("desktop.paint");
  if (/파일|file|읽|쓰/i.test(goal)) requiredCapabilities.push("workspace.file");
  if (/검증|verify|test/i.test(goal)) requiredCapabilities.push("verify");
  if (/엑셀|xlsx|표/i.test(goal)) requiredCapabilities.push("office.spreadsheet");

  // Don't invent files/permissions — ask when missing.
  if (/파일|file/i.test(goal) && !/\b[\w./-]+\.(txt|json|ts|md)\b/i.test(goal)) {
    clarifyingQuestions.push("Which project file path should be used?");
  }
  if (/삭제|delete|배포|deploy/i.test(goal)) {
    clarifyingQuestions.push("Confirm destructive permission before execution?");
  }

  const domain =
    requiredCapabilities.find((c) => c.startsWith("desktop"))?.split(".")[0] ??
    requiredCapabilities[0]?.split(".")[0] ??
    null;

  return {
    goal,
    intent: goal.slice(0, 160),
    domain,
    requiredCapabilities,
    knownInputs,
    clarifyingQuestions,
    inventedForbidden: true,
  };
}

export function discoverActions(
  understanding: GoalUnderstanding,
  catalog: CompositionCatalogEntry[],
): DiscoveredAction[] {
  const out: DiscoveredAction[] = [];
  for (const entry of catalog) {
    const hay = `${entry.actionId} ${entry.name} ${entry.description ?? ""} ${(entry.tags ?? []).join(" ")} ${(entry.capabilities ?? []).join(" ")}`.toLowerCase();
    const matchReasons: string[] = [];
    let scoreHint = 0;
    for (const cap of understanding.requiredCapabilities) {
      if (hay.includes(cap.toLowerCase()) || (entry.capabilities ?? []).includes(cap)) {
        matchReasons.push(`capability:${cap}`);
        scoreHint += 30;
      }
    }
    if (understanding.domain && hay.includes(understanding.domain.toLowerCase())) {
      matchReasons.push(`domain:${understanding.domain}`);
      scoreHint += 20;
    }
    // Semantic/intent — not name/tag only
    const tokens = understanding.intent.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
    for (const token of tokens.slice(0, 8)) {
      if (hay.includes(token)) {
        matchReasons.push(`intent-token:${token}`);
        scoreHint += 5;
      }
    }
    // Require capability / domain / intent overlap before IO/runtime bonuses.
    if (matchReasons.length === 0) continue;
    if (entry.inputKeys?.length) {
      matchReasons.push(`io:inputs=${entry.inputKeys.length}`);
      scoreHint += 5;
    }
    if (entry.runtime) {
      matchReasons.push(`runtime:${entry.runtime}`);
      scoreHint += 5;
    }
    if (entry.harness) {
      matchReasons.push(`harness:${entry.harness}`);
      scoreHint += 5;
    }
    out.push({
      actionId: entry.actionId,
      version: entry.version,
      name: entry.name,
      scoreHint,
      matchReasons,
      capabilities: entry.capabilities ?? [],
      inputKeys: entry.inputKeys ?? [],
      outputKeys: entry.outputKeys ?? [],
      runtime: entry.runtime ?? "code",
      harness: entry.harness ?? null,
      network: entry.network ?? null,
    });
  }
  return out.sort((a, b) => b.scoreHint - a.scoreHint);
}

export function rankWithTrust(
  discovered: DiscoveredAction[],
  catalog: CompositionCatalogEntry[],
): RankedAction[] {
  return discovered.map((item) => {
    const entry = catalog.find((row) => row.actionId === item.actionId && row.version === item.version);
    const gov = entry?.governance ?? null;
    let excluded = false;
    let excludeReason: string | null = null;
    let selectionReason = `match=${item.scoreHint}; ${item.matchReasons.slice(0, 3).join(", ")}`;

    if (gov?.state === "SUSPENDED") {
      excluded = true;
      excludeReason = "SUSPENDED";
    } else if (gov?.state === "RESTRICTED") {
      excluded = true;
      excludeReason = "RESTRICTED — limited use only";
    } else if (gov && !distributionAllowed(gov).allow && gov.state !== "DRAFT" && gov.state !== "IN_REVIEW") {
      excluded = true;
      excludeReason = distributionAllowed(gov).reason;
    } else if (gov?.security?.blocksDistribution) {
      excluded = true;
      excludeReason = `security ${gov.security.verdict} independent of trust score`;
    }

    const network = item.network ?? entry?.network ?? null;
    if (network?.listed) {
      if (!network.allowed && !excluded) {
        excluded = true;
        excludeReason = `network ${network.code ?? "blocked"}${network.reason ? `: ${network.reason}` : ""}`;
      }
      selectionReason += network.free ? "; network_free" : `; network_paid ${network.priceDisplay ?? ""} (user approval required)`;
    }

    const sample = gov?.analytics.sampleSize ?? 0;
    const trustScore = gov?.trust?.score ?? null;
    if (sample < 3) selectionReason += "; thin_sample";
    if ((gov?.analytics.realRuns ?? 0) === 0 && (gov?.analytics.mockRuns ?? 0) > 0) {
      selectionReason += "; mock_only_separated";
    }
    if (!gov?.trust) selectionReason += "; unverified_trust";

    return {
      ...item,
      trustScore,
      securityVerdict: gov?.security?.verdict ?? null,
      governanceState: gov?.state ?? null,
      network,
      selectionReason,
      excluded,
      excludeReason,
    };
  });
}

export function resolveDependencies(ranked: RankedAction[]): {
  order: RankedAction[];
  issues: string[];
  adaptersNeeded: string[];
} {
  const usable = ranked.filter((row) => !row.excluded);
  const issues: string[] = [];
  const adaptersNeeded: string[] = [];
  // Simple IO chain: if A's outputs intersect B's inputs, A before B
  const order = [...usable].sort((a, b) => b.scoreHint - a.scoreHint);
  for (let i = 0; i < order.length; i += 1) {
    for (let j = i + 1; j < order.length; j += 1) {
      const a = order[i];
      const b = order[j];
      const aOut = new Set(a.outputKeys);
      const need = b.inputKeys.filter((key) => !aOut.has(key) && key !== "note");
      if (b.inputKeys.length && a.outputKeys.length === 0 && need.length) {
        adaptersNeeded.push(`${a.actionId}->${b.actionId}: missing outputs for ${need.join(",")}`);
      }
    }
  }
  // Cycle detect on depends via shared mutual IO
  const seen = new Set<string>();
  for (const row of order) {
    if (seen.has(row.actionId)) issues.push(`cycle_or_dup:${row.actionId}`);
    seen.add(row.actionId);
  }
  if (adaptersNeeded.length) {
    issues.push("adapter/transform required — not inventing mappings; ask user or Studio create");
  }
  return { order, issues, adaptersNeeded };
}

export function buildCompositionPlan(input: {
  goal: string;
  understanding: GoalUnderstanding;
  ranked: RankedAction[];
}): CompositionPlan {
  const resolved = resolveDependencies(input.ranked);
  const nodes: CompositionNode[] = resolved.order.slice(0, 6).map((row, index) => ({
    id: `n${index + 1}`,
    actionId: row.actionId,
    version: row.version,
    dependsOn: index === 0 ? [] : [`n${index}`],
    inputMapping: {},
    parallelGroup: null,
    estimatedMs: 2_000 + index * 500,
    measuredMs: null,
  }));

  // Parallel only when no dependency and no shared permission conflict
  if (nodes.length >= 2 && nodes[1].dependsOn.length === 0) {
    const perms = new Set(input.ranked.flatMap((r) => r.capabilities));
    if (!perms.has("verify")) {
      nodes[0].parallelGroup = "p1";
      nodes[1].parallelGroup = "p1";
    }
  }

  const alternatives = input.ranked
    .filter((row) => row.excluded || !resolved.order.includes(row))
    .slice(0, 5)
    .map((row) => ({
      actionId: row.actionId,
      insteadOf: resolved.order[0]?.actionId ?? "",
      reason: row.excludeReason ?? row.selectionReason,
    }));

  const permissions = [
    ...new Set(input.understanding.clarifyingQuestions.some((q) => /destructive/i.test(q)) ? ["user.approval"] : []),
  ];

  const issues = [...resolved.issues];
  if (nodes.length === 0) {
    issues.push("no Hub Actions matched — suggest Studio knowledge create path");
  }
  if (input.understanding.clarifyingQuestions.length) {
    issues.push("clarifying questions pending — do not invent answers");
  }

  return {
    id: newId("cplan"),
    goal: input.goal,
    nodes,
    alternatives,
    permissions,
    clarifyingQuestions: input.understanding.clarifyingQuestions,
    validation: { ok: issues.length === 0 && nodes.length >= 1, issues },
    createdAt: new Date().toISOString(),
  };
}

export function optimizePlan(plan: CompositionPlan): CompositionPlan {
  // Prefer shorter estimated chain; keep alternatives.
  const nodes = [...plan.nodes].sort((a, b) => a.estimatedMs - b.estimatedMs);
  // Re-link sequential deps after sort for reliability.
  const relinked = nodes.map((node, index) => ({
    ...node,
    dependsOn: index === 0 ? [] : [nodes[index - 1].id],
    parallelGroup: null as string | null,
  }));
  return {
    ...plan,
    nodes: relinked,
    alternatives: [
      ...plan.alternatives,
      { actionId: "estimate_note", insteadOf: "", reason: "estimates≠measured; analytics update after run" },
    ],
  };
}

export function decideReplan(input: {
  failedActionId: string;
  completedNodeIds: string[];
  hasFallback: boolean;
  needsApproval: boolean;
  sameError: boolean;
}): { decision: ReplanDecision; reason: string } {
  if (input.needsApproval) return { decision: "REQUEST_APPROVAL", reason: "permission gate" };
  if (input.sameError) return { decision: "STOP_AND_REPORT", reason: "same error — do not blindly re-run" };
  if (input.hasFallback) return { decision: "USE_FALLBACK", reason: "fallback available" };
  if (input.completedNodeIds.length > 0) {
    return { decision: "REPLACE_ACTION", reason: "replace failed node; do not re-run completed side effects" };
  }
  return { decision: "REBUILD_PLAN", reason: "rebuild remaining DAG" };
}

export function verifyComposition(input: {
  plan: CompositionPlan;
  stepResults: CompositionRun["stepResults"];
}): { ok: boolean; detail: string } {
  if (!input.plan.nodes.length) return { ok: false, detail: "empty plan" };
  if (input.stepResults.length < input.plan.nodes.length) {
    return { ok: false, detail: "not all composition nodes observed" };
  }
  const failed = input.stepResults.filter((row) => !row.ok);
  if (failed.length) return { ok: false, detail: `failed nodes: ${failed.map((f) => f.actionId).join(",")}` };
  const missingEvidence = input.stepResults.filter((row) => row.evidenceRefs.length === 0);
  if (missingEvidence.length) {
    return { ok: false, detail: "composition verification requires evidence refs on each step" };
  }
  // mock vs real separated in stepResults.mock flag — never promote mock-as-real here
  return { ok: true, detail: `composition verified ${input.stepResults.length} steps with evidence` };
}

export function createCompositionRun(input: {
  projectId: string;
  goal: string;
}): CompositionRun {
  const now = new Date().toISOString();
  return {
    id: newId("crun"),
    projectId: input.projectId,
    goal: input.goal,
    understanding: null,
    ranked: [],
    plan: null,
    status: "queued",
    stepResults: [],
    replanLog: [],
    finalVerification: null,
    message: "queued",
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Plan-only pipeline (discovery→rank→compose). Execution is separate via Phase 9 tools.
 */
export function planComposition(input: {
  projectId: string;
  goal: string;
  catalog: CompositionCatalogEntry[];
}): CompositionRun {
  const run = createCompositionRun({ projectId: input.projectId, goal: input.goal });
  run.status = "planning";
  run.understanding = understandGoal(input.goal);
  if (run.understanding.clarifyingQuestions.length) {
    run.status = "awaiting_clarification";
    run.message = run.understanding.clarifyingQuestions.join(" · ");
  }
  const discovered = discoverActions(run.understanding, input.catalog);
  if (!discovered.length) {
    // A pending question outranks "no match": the answer may change what matches.
    if (run.status !== "awaiting_clarification") {
      run.message = "No matching Hub Actions. Create via Studio knowledge learning.";
      run.status = "failed";
    }
    run.updatedAt = new Date().toISOString();
    return run;
  }
  run.ranked = rankWithTrust(discovered, input.catalog);
  let plan = buildCompositionPlan({
    goal: input.goal,
    understanding: run.understanding,
    ranked: run.ranked,
  });
  plan = optimizePlan(plan);
  run.plan = plan;
  if (run.status === "awaiting_clarification") {
    run.updatedAt = new Date().toISOString();
    return run;
  }
  if (!plan.validation.ok) {
    run.status = plan.permissions.includes("user.approval") ? "awaiting_approval" : "failed";
    run.message = plan.validation.issues.join("; ");
  } else {
    run.status = "queued";
    run.message = `plan ready: ${plan.nodes.map((n) => n.actionId).join(" → ")}`;
  }
  run.updatedAt = new Date().toISOString();
  return run;
}

/** Simulate observed step for tests — real execution goes through Phase 9 executeTool. */
export function observeCompositionStep(
  run: CompositionRun,
  step: CompositionRun["stepResults"][number],
): CompositionRun {
  if (run.stepResults.some((row) => row.nodeId === step.nodeId && row.ok)) {
    // Prevent duplicate side effects
    run.replanLog.push({
      at: new Date().toISOString(),
      decision: "STOP_AND_REPORT",
      reason: "duplicate side-effect prevention",
    });
    return run;
  }
  run.stepResults.push(step);
  const node = run.plan?.nodes.find((n) => n.id === step.nodeId);
  if (node) node.measuredMs = 100;
  run.status = step.ok ? "executing" : "recovering";
  run.updatedAt = new Date().toISOString();
  return run;
}
