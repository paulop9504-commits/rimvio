import { buildCapabilityNeedHint } from "@/lib/action-platform/capability-miss";
import {
  discoverHubActions,
  discoverInactiveActions,
  parseIntent,
} from "@/lib/action-platform/discovery";
import { runWithLocalHubPolicy } from "@/lib/action-platform/hybrid/local-hub";
import { recordCapabilityMiss } from "@/lib/action-platform/runtime";
import { newId } from "@/lib/action-platform/ids";
import type { Phase, ProductAgentRun } from "@/lib/action-platform/types";
import { spineIngressFromLegacy } from "@/lib/workstream/spine-ingress-helpers";
import {
  defaultMetricIdsForUtterance,
  extractEntityHint,
  queryFacts,
  utteranceNeedsDataPool,
} from "@/lib/data-pool/access";
import { evaluateFormula } from "@/lib/formula-pool/evaluate";
import { tryFormulaComposeCompare } from "@/lib/formula-pool/compose-compare";
import { tryOntologyAwarePlan } from "@/lib/ontology-pool/agent/run";
import { discoverPublishedForAgent } from "@/lib/unified-resource/discover";
import { trackShopEngage } from "@/lib/unified-resource/engage";
import { searchHubResources } from "@/lib/resource-discovery/search";
import { getExecutableAction } from "@/lib/action-platform/registry";
import { composeFromDiscovery } from "@/lib/resource-composition/compose";
import { executeCompositionPlan } from "@/lib/resource-composition/execute";
import {
  planFromProposedWorkflow,
  type ProposedWorkflowNode,
} from "@/lib/resource-composition/workflow-contract";
import {
  annotatePlanWithIntent,
  buildTaskGraphFromIntent,
  stampResourceVersions,
} from "@/lib/resource-composition/task-graph";
import { platformRequestUnsupported } from "@/lib/action-platform/need-gate";
import { withExecutionHonesty } from "@/lib/action-platform/execution-honesty";
import { withDesktopExecutionContract } from "@/lib/action-platform/desktop-execution-contract";
import { productUtteranceAsksForStudio, STUDIO_BOUNDARY_MESSAGE } from "@/lib/action-platform/agent-boundary";

function taskProgressFor(input: {
  status: "succeeded" | "failed";
  trustedAcquisition?: ProductAgentRun["trustedAcquisition"];
  executions: Array<{ output?: Record<string, unknown> }>;
}): NonNullable<ProductAgentRun["taskProgress"]> {
  const packagePublished =
    input.trustedAcquisition?.decision === "published" ||
    input.trustedAcquisition?.decision === "already_published" ||
    input.trustedAcquisition?.decision === "reuse";
  const runtimeExecuted = input.executions.some((execution) => {
    const output = execution.output ?? {};
    return output.dryRun !== true && output.uiInteracted === true && output.paintOpened === true;
  });
  const colorBlocked = input.executions.some((execution) => {
    const colors = execution.output?.colorVerification;
    if (!colors || colors === "not_verified") return false;
    if (typeof colors !== "object") return true;
    return Object.values(colors as Record<string, string>).some((value) => value !== "passed");
  });
  const taskCompleted = input.status === "succeeded" && runtimeExecuted && !colorBlocked;
  const dryRun = input.executions.some((execution) => execution.output?.dryRun === true);
  const stage = taskCompleted
    ? "task_completed"
    : input.trustedAcquisition?.decision === "gap" && input.executions.length === 0
      ? "capability_gap"
      : input.status === "failed"
        ? "failed"
        : dryRun
          ? "dry_run"
          : runtimeExecuted
            ? "runtime_executed"
            : packagePublished
              ? "package_published"
              : "failed";
  return { packagePublished, runtimeExecuted, taskCompleted, stage };
}

export type ProductAgentOptions = {
  actorId?: string;
  allowActionExecute?: boolean;
  /** User explicitly confirmed destructive Action (e.g. shutdown). */
  confirmDestructive?: boolean;
  /** Default true for shutdown/desktop. Real OS needs allow* + env gates. */
  dryRun?: boolean;
  allowRealShutdown?: boolean;
  /** Real mspaint OS interact — needs RIMVIO_ALLOW_REAL_DESKTOP=1. */
  allowRealDesktop?: boolean;
  /** Real allowlisted CSV/xlsx file work (Phase 2.3). */
  allowRealFiles?: boolean;
  /** Real software install (Phase 2.4). */
  allowRealInstall?: boolean;
  /** Pass confirmInstall into software Action input shaping via confirmDestructive bridge when set. */
  confirmSoftwareInstall?: boolean;
  /**
   * Structured workflow proposal. Validated and converted to a CompositionPlan
   * before any handler. Permissions come from the registry, not the proposal.
   */
  proposedWorkflow?: ProposedWorkflowNode[];
  proposedPlanId?: string;
  /** Merge Local Hub into Discovery (Desktop / local-first). SaaS leaves unset/false. */
  includeLocalHub?: boolean;
  environment?: "saas" | "desktop" | "local_first";
};

/**
 * Rimvio Product Agent — discovers Hub Registry Actions and runs them via Runtime.
 * Never opens Studio project sources or executes OS commands itself.
 */
export async function runProductAgent(
  utterance: string,
  actorIdOrOptions: string | ProductAgentOptions = "guest",
): Promise<ProductAgentRun> {
  const options: ProductAgentOptions =
    typeof actorIdOrOptions === "string" ? { actorId: actorIdOrOptions } : actorIdOrOptions;
  const includeLocalHub =
    options.includeLocalHub ??
    (options.environment === "desktop" || options.environment === "local_first"
      ? true
      : options.environment === "saas"
        ? false
        : undefined);
  if (productUtteranceAsksForStudio(utterance)) {
    return {
      id: newId("run"),
      utterance,
      status: "failed",
      dataMode: "none",
      executionMode: "unsupported",
      phases: [{ id: "boundary", label: "Studio", status: "skipped", detail: STUDIO_BOUNDARY_MESSAGE }],
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
      spineEntered: false,
      message: STUDIO_BOUNDARY_MESSAGE,
    };
  }
  return runWithLocalHubPolicy(includeLocalHub, async () => {
    const run = await runProductAgentBody(utterance, options);
    const honest = withExecutionHonesty(run, { dryRunRequested: options.dryRun === true });
    return withDesktopExecutionContract(honest, { dryRunRequested: options.dryRun === true });
  });
}

async function runProductAgentBody(
  utterance: string,
  options: ProductAgentOptions,
): Promise<ProductAgentRun> {
  const actorId = options.actorId ?? "guest";
  const id = newId("run");
  const text = utterance.trim();
  const phases: Phase[] = [];
  const { shouldIncludeLocalHub, hydrateLocalHubHandlers } = await import(
    "@/lib/action-platform/hybrid/local-hub"
  );
  if (shouldIncludeLocalHub()) await hydrateLocalHubHandlers();

  // B: One Agent Runtime ingress (ADR-045) — Hub execution stays Executor capability.
  const spine = spineIngressFromLegacy({
    source: "action-platform",
    contextEventId: `hub-agent:${id}`,
    utterance: text || utterance,
    stage: "goal_state",
    syncGoal: Boolean(text),
    runJudgment: Boolean(text),
  });
  phases.push({
    id: "spine",
    label: "Agent Spine",
    status: "done",
    detail: `entered ${spine.source} · stage=${spine.stage}`,
  });

  if (options.proposedWorkflow) {
    return runProposedWorkflow(id, text || "proposed workflow", options, phases);
  }

  if (!text) {
    return {
      id,
      utterance,
      status: "failed",
      dataMode: "none",
      phases: [
        ...phases,
        { id: "intent", label: "목표 분석", status: "failed", detail: "요청이 비어 있습니다." },
      ],
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
      spineEntered: true,
      spineContextEventId: spine.contextEventId,
      message: "요청을 입력해 주세요.",
    };
  }

  const composeEarly = await tryFormulaComposeCompare(text, id);
  if (composeEarly.handled && composeEarly.run) {
    return composeEarly.run;
  }

  const ontologyEarly = await tryOntologyAwarePlan(text, id, {
    allowActionExecute: options.allowActionExecute,
  });
  if (ontologyEarly.handled && ontologyEarly.run) {
    return ontologyEarly.run;
  }

  const shop = await discoverPublishedForAgent(text);
  if (shop.handled) {
    const engage =
      shop.hits.length > 0
        ? await trackShopEngage({
            utterance: text,
            actorId,
            agentRunId: id,
            hits: shop.hits,
          })
        : { recommends: [], inquiries: [], skipped: [], note: "no hits" };
    const inquireLine =
      engage.inquiries.length > 0
        ? ` · inquiries opened: ${engage.inquiries.map((row) => row.inquiryId).join(", ")}`
        : "";
    return {
      id,
      utterance: text,
      status: "succeeded",
      dataMode: "none",
      phases: [
        {
          id: "unified_discover",
          label: "Hub resource search",
          status: "done",
          detail: shop.note,
        },
        {
          id: "unified_engage",
          label: "Recommend / inquiry track",
          status: "done",
          detail: engage.note,
        },
      ],
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
      unifiedDiscover: {
        hits: shop.hits,
        note: shop.note,
        recommends: engage.recommends.map((row) => ({
          eventId: row.eventId,
          resourceId: row.resourceId,
          resourceTitle: row.resourceTitle,
        })),
        inquiries: engage.inquiries.map((row) => ({
          inquiryId: row.inquiryId,
          resourceId: row.resourceId,
          status: row.status,
          resourceTitle: row.resourceTitle,
        })),
        engageNote: engage.note,
      },
      message:
        shop.hits.length > 0
          ? `Hub listings (recommend/inquire): ${shop.hits.map((h) => h.title).join(", ")}${inquireLine}`
          : shop.note,
    };
  }

  const intent = parseIntent(text);
  const intentPlanSnapshot: ProductAgentRun["intentPlan"] = {
    goal: intent.goal,
    tasks: intent.tasks,
    needs: intent.needs,
    outputs: intent.outputs,
    constraints: intent.constraints,
    successCriteria: intent.successCriteria,
    preferredRoles: intent.preferredRoles,
  };
  const unboundGraph = buildTaskGraphFromIntent(intent, text);
  phases.push({
    id: "intent",
    label: "목표 분석",
    status: "done",
    detail: `${intent.goal.slice(0, 120)} · needs=${intent.needs.join("|")} · outputs=${intent.outputs.join(",")}`,
  });
  phases.push({
    id: "plan",
    label: "Task Graph",
    status: "done",
    detail: `unbound steps=${unboundGraph.steps.length} · ${intent.tasks.join(" → ")}`,
  });

  // P0-2: explicit OS mismatch in utterance → unsupported (never succeed via host-only Action)
  const osMismatch = platformRequestUnsupported(text);
  if (osMismatch) {
    const need = buildCapabilityNeedHint(text);
    const evidenceId = await recordCapabilityMiss({
      utterance: text,
      actionId: null,
      actionVersion: null,
      deployment: "missing",
      reason: osMismatch.message,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
    });
    phases.push({
      id: "discover",
      label: "Hub 검색",
      status: "failed",
      detail: `unsupported_runtime requested=${osMismatch.requested} host=${osMismatch.host}`,
    });
    for (const phase of [
      ["compose", "조합"],
      ["schema", "Schema"],
      ["permission", "권한"],
      ["execute", "실행"],
      ["verify", "검증"],
      ["outcome", "결과"],
    ] as const) {
      phases.push({ id: phase[0], label: phase[1], status: "skipped", detail: "OS Runtime 미지원" });
    }
    return {
      id,
      utterance: text,
      status: "failed",
      dataMode: "none",
      phases,
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [evidenceId],
      spineEntered: true,
      spineContextEventId: spine.contextEventId,
      intentPlan: intentPlanSnapshot,
      replanCount: 0,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
      message: osMismatch.message,
    };
  }

  let dataPool: ProductAgentRun["dataPool"];
  if (utteranceNeedsDataPool(text)) {
    const entityName = extractEntityHint(text) ?? undefined;
    const metricIds = defaultMetricIdsForUtterance(text);
    const looked = await queryFacts({ entityName, metricIds, requireVerified: true });
    dataPool = {
      entityId: looked.facts[0]?.entityId ?? looked.derived[0]?.entityId ?? null,
      facts: looked.facts.map((fact) => ({
        factId: fact.id,
        metricId: fact.metricId,
        value: fact.value,
        unit: fact.unit,
        period: fact.period,
        version: fact.version,
        sourceId: fact.sourceId,
      })),
      derived: looked.derived.map((fact) => ({
        id: fact.id,
        metricId: fact.metricId,
        value: fact.value,
        unit: fact.unit,
        formula: fact.formula,
        inputVersions: fact.inputVersions,
      })),
      missing: looked.missing,
    };
    phases.push({
      id: "data_pool",
      label: "Data Pool 조회",
      status: looked.facts.length > 0 || looked.derived.length > 0 ? "done" : "failed",
      detail:
        looked.facts.length > 0 || looked.derived.length > 0
          ? `verified facts=${looked.facts.length} derived=${looked.derived.length} missing=${looked.missing.join(",") || "none"}`
          : `verified facts 없음 · missing=${looked.missing.join(",") || "all"} (미검증 데이터는 사용하지 않음)`,
    });

    const revenue = looked.facts.find((fact) => fact.metricId === "revenue");
    const opInc = looked.facts.find((fact) => fact.metricId === "operating_income");
    if (revenue && opInc && /재무|영업이익률|마진|margin|분석/i.test(text)) {
      try {
        const margin = await evaluateFormula({
          formulaId: "finance.operating-margin",
          version: "1.0.0",
          entityId: revenue.entityId,
          period: revenue.period,
          slotFactIds: {
            revenue: revenue.id,
            operating_income: opInc.id,
          },
          persist: true,
        });
        dataPool.derived = [
          ...dataPool.derived.filter((row) => row.metricId !== "operating_margin"),
          {
            id: margin.derivedFactId ?? `formula:${margin.formulaId}`,
            metricId: margin.outputMetricId,
            value: margin.value,
            unit: margin.unit,
            formula: `${margin.formulaId}@${margin.formulaVersion}: ${margin.expression}`,
            inputVersions: margin.inputVersions,
          },
        ];
        dataPool.missing = dataPool.missing.filter((id) => id !== "operating_margin");
        phases.push({
          id: "formula_pool",
          label: "Formula Pool",
          status: "done",
          detail: `${margin.formulaId}@${margin.formulaVersion} → ${margin.value}`,
        });
      } catch (error) {
        phases.push({
          id: "formula_pool",
          label: "Formula Pool",
          status: "failed",
          detail: error instanceof Error ? error.message : "formula failed",
        });
      }
    }
  }

  const resourceDiscovery = await searchHubResources(text);
  phases.push({
    id: "resource_discover",
    label: "Hub Resource Discovery",
    status: "done",
    detail: `source=${resourceDiscovery.source} hits=${resourceDiscovery.hits.length}`,
  });

  let hits = await discoverHubActions(text);
  const inactive = await discoverInactiveActions(text);
  const blockedCapability =
    inactive[0] && (!hits[0] || inactive[0].score > hits[0].score) ? inactive[0] : null;
  let trustedAcquisition: ProductAgentRun["trustedAcquisition"] | null = null;
  if (!blockedCapability) {
    const { tryTrustedAcquisition, shouldAttemptAcquisition, preferTrustedHits, syncPublishedDrawingPlan } =
      await import("@/lib/action-platform/trusted-acquisition");
    const synced = await syncPublishedDrawingPlan(text);
    if (!synced.ok) {
      trustedAcquisition = {
        decision: "rejected",
        executorId: "windows_pointer_v1",
        actionId: null,
        packageState: "rejected",
        taskCompleted: false,
        message: synced.reason,
        liveAssertions: "not_run",
      };
      hits = [];
    } else if (shouldAttemptAcquisition(text, hits)) {
      trustedAcquisition = await tryTrustedAcquisition(text);
      if (trustedAcquisition.decision === "published" || trustedAcquisition.decision === "already_published") {
        hits = await discoverHubActions(text);
        phases.push({
          id: "acquire",
          label: "Action 패키지",
          status: hits.length > 0 ? "done" : "failed",
          detail: `${trustedAcquisition.actionId} · ${trustedAcquisition.packageState} · 작업 완료 아님`,
        });
      } else {
        phases.push({
          id: "acquire",
          label: "Action 패키지",
          status: "failed",
          detail: trustedAcquisition.message,
        });
      }
    }
    hits = preferTrustedHits(text, hits);
  }
  if (hits.length === 0 || blockedCapability) {
    const hasVerifiedFacts =
      (dataPool?.facts.length ?? 0) > 0 || (dataPool?.derived.length ?? 0) > 0;
    if (hasVerifiedFacts && !blockedCapability) {
      phases.push({
        id: "discover",
        label: "Hub 검색",
        status: "skipped",
        detail: "Data Pool verified facts로 응답 · Hub Action 불필요",
      });
      for (const phase of [
        ["compose", "조합"],
        ["schema", "Schema"],
        ["permission", "권한"],
        ["execute", "실행"],
      ] as const) {
        phases.push({ id: phase[0], label: phase[1], status: "skipped", detail: "Data Pool 경로" });
      }
      phases.push({
        id: "verify",
        label: "검증",
        status: "done",
        detail: `Data Pool citations=${dataPool!.facts.length} derived=${dataPool!.derived.length}`,
      });
      phases.push({
        id: "outcome",
        label: "결과",
        status: "done",
        detail: "verified facts only — LLM invent 금지",
      });
      const factLine = dataPool!.facts
        .map((fact) => `${fact.metricId}=${fact.value} ${fact.unit} (${fact.period ?? "point"} v${fact.version})`)
        .join("; ");
      const derivedLine = dataPool!.derived
        .map((fact) => `${fact.metricId}=${fact.value} via ${fact.formula}`)
        .join("; ");
      return {
        id,
        utterance: text,
        status: "succeeded",
        dataMode: "live",
        phases,
        plan: [],
        executions: [],
        artifacts: [],
        evidenceIds: [],
        dataPool,
        spineEntered: true,
        spineContextEventId: spine.contextEventId,
        intentPlan: intentPlanSnapshot,
        replanCount: 0,
        message: `Data Pool verified facts: ${factLine}${derivedLine ? ` · derived: ${derivedLine}` : ""}${
          dataPool!.missing.length ? ` · missing: ${dataPool!.missing.join(", ")}` : ""
        }`,
      };
    }

    const blocked = blockedCapability ?? inactive[0];
    const need = buildCapabilityNeedHint(text);
    const message = blocked
      ? blocked.deployment === "deleted"
        ? `Hub에서 「${blocked.action.name}」 기능이 삭제되어 실행할 수 없습니다. Runtime은 호출하지 않았습니다.`
        : `Hub에서 「${blocked.action.name}」 기능이 비활성화되어 실행할 수 없습니다. Runtime은 호출하지 않았습니다.`
      : need.messageKo;
    const evidenceId = await recordCapabilityMiss({
      utterance: text,
      actionId: blocked?.action.id ?? null,
      actionVersion: blocked?.action.version ?? null,
      deployment: blocked?.deployment ?? "missing",
      reason: message,
      adapter: blocked?.action.runtimeRequirements.adapter,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
    });
    phases.push({
      id: "discover",
      label: "Hub 검색",
      status: "failed",
      detail: blocked
        ? `${blocked.action.id}:${blocked.deployment}`
        : `capability_miss intent=${need.suggestedResource.intent}`,
    });
    for (const phase of [
      ["compose", "조합"],
      ["schema", "Schema"],
      ["permission", "권한"],
      ["execute", "실행"],
      ["verify", "검증"],
      ["outcome", "결과"],
    ] as const) {
      phases.push({ id: phase[0], label: phase[1], status: "skipped", detail: "Runtime 미호출" });
    }
    return {
      id,
      utterance: text,
      status: "failed",
      dataMode: "none",
      phases,
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [evidenceId],
      dataPool,
      spineEntered: true,
      spineContextEventId: spine.contextEventId,
      intentPlan: intentPlanSnapshot,
      replanCount: 0,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
      trustedAcquisition: trustedAcquisition ?? undefined,
      taskProgress: taskProgressFor({
        status: "failed",
        trustedAcquisition: trustedAcquisition ?? undefined,
        executions: [],
      }),
      message: trustedAcquisition ? `${message} ${trustedAcquisition.message}` : message,
    };
  }

  phases.push({
    id: "discover",
    label: "Hub Action 검색",
    status: "done",
    detail: hits
      .slice(0, 5)
      .map((hit) => `${hit.action.id}@${hit.action.version}(${hit.score})`)
      .join(", "),
  });
  phases.push({
    id: "bind",
    label: "Need → Resource 바인딩",
    status: "done",
    detail: `bound ${hits.length} Discovery hit(s) · intent needs=${intent.needs.join("|")}`,
  });

  const discoverySource =
    resourceDiscovery.source === "postgres" && hits.length > 0
      ? ("mixed" as const)
      : hits.length > 0
        ? ("action_registry" as const)
        : resourceDiscovery.source;

  let composition = annotatePlanWithIntent(
    stampResourceVersions(
      await composeFromDiscovery({
        utterance: text,
        actionHits: hits,
        resourceHits: resourceDiscovery.hits,
        discoverySource,
        intent,
      }),
      hits,
    ),
    intent,
  );

  const boundActions = composition.steps.filter(
    (s) => s.resourceType === "action" && s.bindingStatus === "bound",
  );
  phases.push({
    id: "compose",
    label: "Composition",
    status: boundActions.length > 0 ? "done" : "failed",
    detail:
      boundActions.length > 0
        ? composition.steps
            .map((s) =>
              s.resourceVersion
                ? `${s.resourceId}@${s.resourceVersion}[g${s.parallelGroup}]`
                : `${s.stepId}[g${s.parallelGroup}]`,
            )
            .join(" → ")
        : "Need-bound Composition empty — unrelated Actions removed",
  });

  if (boundActions.length === 0) {
    const { tryTrustedAcquisition } = await import("@/lib/action-platform/trusted-acquisition");
    trustedAcquisition = await tryTrustedAcquisition(text);
    if (trustedAcquisition.decision === "published" || trustedAcquisition.decision === "already_published") {
      const rebound = await discoverHubActions(text);
      if (rebound.length > 0) {
        composition = annotatePlanWithIntent(
          stampResourceVersions(
            await composeFromDiscovery({
              utterance: text,
              actionHits: rebound,
              resourceHits: resourceDiscovery.hits,
              discoverySource: "action_registry",
              intent,
            }),
            rebound,
          ),
          intent,
        );
        phases.push({
          id: "acquire",
          label: "Action 패키지",
          status: "done",
          detail: `${trustedAcquisition.actionId} · ${trustedAcquisition.packageState} · 작업 완료 아님`,
        });
      }
    } else {
      phases.push({
        id: "acquire",
        label: "Action 패키지",
        status: "failed",
        detail: trustedAcquisition.message,
      });
    }
  }

  const boundAfter = composition.steps.filter((s) => s.resourceType === "action" && s.bindingStatus === "bound");
  if (boundAfter.length === 0) {
    const need = buildCapabilityNeedHint(text);
    const evidenceId = await recordCapabilityMiss({
      utterance: text,
      actionId: null,
      actionVersion: null,
      deployment: "missing",
      reason: need.messageKo,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
    });
    for (const phase of [
      ["schema", "Schema"],
      ["permission", "권한"],
      ["execute", "실행"],
      ["verify", "검증"],
      ["outcome", "결과"],
    ] as const) {
      phases.push({ id: phase[0], label: phase[1], status: "skipped", detail: "Composition 거부" });
    }
    return {
      id,
      utterance: text,
      status: "failed",
      dataMode: "none",
      phases,
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [evidenceId],
      dataPool,
      spineEntered: true,
      spineContextEventId: spine.contextEventId,
      intentPlan: intentPlanSnapshot,
      replanCount: 0,
      capabilityNeed: {
        goal: need.goal,
        tasks: need.tasks,
        needs: need.needs,
        preferredRoles: need.preferredRoles,
        suggestedResource: need.suggestedResource,
      },
      trustedAcquisition: trustedAcquisition ?? undefined,
      taskProgress: taskProgressFor({
        status: "failed",
        trustedAcquisition: trustedAcquisition ?? undefined,
        executions: [],
      }),
      message: trustedAcquisition ? `${need.messageKo} ${trustedAcquisition.message}` : need.messageKo,
    };
  }

  if (!trustedAcquisition) {
    const owned = hits.find(
      (hit) =>
        hit.action.metadata.creatorId === "trusted-acquisition" &&
        boundAfter.some((step) => step.resourceId === hit.action.id),
    );
    if (owned) {
      trustedAcquisition = {
        decision: "reuse",
        executorId: owned.action.metadata.executorId ?? null,
        actionId: owned.action.id,
        packageState: "published",
        taskCompleted: false,
        message: `이미 등록된 ${owned.action.id}를 그대로 씁니다. 패키지를 다시 만들지 않습니다.`,
        liveAssertions: "not_run",
      };
    }
  }

  const destructivePending = composition.steps.find(
    (s) => s.permission.destructive && options.confirmDestructive !== true,
  );
  if (destructivePending) {
    phases.push({
      id: "schema",
      label: "Schema",
      status: "done",
      detail: "Input Schema 대기 (확인 전)",
    });
    phases.push({
      id: "permission",
      label: "권한",
      status: "failed",
      detail: "파괴적 Action — 사용자 확인 필요 (저장되지 않은 작업이 있을 수 있음)",
    });
    for (const phase of [
      ["execute", "실행"],
      ["verify", "검증"],
      ["outcome", "결과"],
    ] as const) {
      phases.push({ id: phase[0], label: phase[1], status: "skipped", detail: "확인 대기" });
    }
    return {
      id,
      utterance: text,
      status: "failed",
      dataMode: "none",
      phases,
      plan: composition.steps
        .filter((s) => s.resourceType === "action")
        .map((s) => ({ actionId: s.resourceId, name: s.title, reason: s.reason })),
      executions: [],
      artifacts: [],
      evidenceIds: [],
      spineEntered: true,
      spineContextEventId: spine.contextEventId,
      intentPlan: intentPlanSnapshot,
      replanCount: 0,
      composition: {
        planId: composition.planId,
        discoverySource: composition.discoverySource,
        stepCount: composition.steps.length,
        evidenceId: "",
        validationErrors: ["destructive_requires_confirmation"],
      },
      message: `${destructivePending.title}은 명시적 확인이 필요합니다. confirmDestructive=true 로 다시 요청하세요. 파괴적 OS 동작의 기본은 Dry Run이며, 실제 실행은 Runtime 승인 게이트가 별도로 필요합니다. 저장되지 않은 작업이 있을 수 있습니다.`,
    };
  }

  const execOptions = {
    actorId,
    allowActionExecute: options.allowActionExecute,
    confirmDestructive: options.confirmDestructive,
    dryRun: options.dryRun,
    allowRealShutdown: options.allowRealShutdown,
    allowRealDesktop: options.allowRealDesktop,
    allowRealFiles: options.allowRealFiles ?? options.allowRealDesktop,
    allowRealInstall: options.allowRealInstall,
    confirmSoftwareInstall: options.confirmSoftwareInstall,
  };

  let ran = await executeCompositionPlan(composition, execOptions);
  let replanCount = 0;

  // Phase 1: one replan tick — exclude failed ids, rediscover, recompose. Never re-run destructive.
  const planHasDestructive = composition.steps.some((s) => s.permission.destructive);
  if (ran.blocked && !planHasDestructive) {
    const failedIds = new Set(
      ran.executions.filter((e) => !e.verified || e.status === "failed").map((e) => e.actionId),
    );
    for (const step of composition.steps) {
      if (step.resourceType === "action" && step.resourceId) failedIds.add(step.resourceId);
    }
    const { preferTrustedHits } = await import("@/lib/action-platform/trusted-acquisition");
    const rediscovered = preferTrustedHits(
      text,
      (await discoverHubActions(text, 12)).filter((hit) => !failedIds.has(hit.action.id)),
    );
    if (rediscovered.length > 0) {
      replanCount = 1;
      composition = annotatePlanWithIntent(
        stampResourceVersions(
          await composeFromDiscovery({
            utterance: text,
            actionHits: rediscovered,
            resourceHits: resourceDiscovery.hits,
            discoverySource,
            intent,
          }),
          rediscovered,
        ),
        intent,
      );
      composition = { ...composition, replanCount: 1 };
      phases.push({
        id: "replan",
        label: "재계획 (1틱)",
        status: "done",
        detail: `excluded=${[...failedIds].join(",") || "none"} · rebound ${rediscovered
          .slice(0, 3)
          .map((h) => `${h.action.id}@${h.action.version}`)
          .join(", ")}`,
      });
      if (!composition.steps.some((s) => s.permission.destructive)) {
        ran = await executeCompositionPlan(composition, execOptions);
      } else {
        phases.push({
          id: "replan_guard",
          label: "재계획 가드",
          status: "failed",
          detail: "destructive Action은 재실행하지 않습니다.",
        });
      }
    } else {
      phases.push({
        id: "replan",
        label: "재계획 (1틱)",
        status: "failed",
        detail: "대체 Hub Resource 없음 — capability miss 경로 유지",
      });
    }
  }

  // Action Runtime evidence first (legacy callers read evidenceIds[0] via readEvidence).
  // Composition evidence lives on run.composition.evidenceId (cev_*).
  const evidenceIds = [
    ...ran.executions.map((e) => e.evidenceId).filter((x): x is string => Boolean(x)),
    ran.evidence.id,
  ];

  phases.push({
    id: "schema",
    label: "Schema",
    status: ran.validationOk && !ran.evidence.validationErrors.includes("schema_failed") ? "done" : "failed",
    detail: ran.validationOk
      ? ran.evidence.validationErrors.includes("schema_failed")
        ? "Input Schema 검증 실패로 Runtime 전 차단"
        : "Input Schema 통과"
      : ran.validationErrors.join("; "),
  });
  phases.push({
    id: "permission",
    label: "권한",
    status: ran.evidence.validationErrors.includes("permission_failed") ? "failed" : "done",
    detail: ran.evidence.validationErrors.includes("permission_failed")
      ? "권한이 거절되었습니다."
      : "Runtime permission 통과",
  });
  phases.push({
    id: "execute",
    label: "Runtime 실행",
    status: ran.blocked && ran.executions.length === 0 ? "failed" : ran.blocked ? "failed" : "done",
    detail:
      ran.executions.map((execution) => `${execution.actionId}:${execution.outcome}`).join(", ") ||
      "실행되지 않음",
  });
  phases.push({
    id: "verify",
    label: "검증",
    status: ran.blocked ? "failed" : "done",
    detail: ran.blocked
      ? ran.executions.map((execution) => execution.failureReason ?? "unverified").join("; ") || "검증 실패"
      : `Verification + Composition Evidence ${ran.evidence.id}`,
  });
  phases.push({
    id: "outcome",
    label: "결과",
    status: ran.blocked ? "failed" : "done",
    detail: ran.blocked
      ? "성공으로 표시하지 않습니다."
      : `${ran.artifacts.length}개 산출물 · evidence=${evidenceIds.length} · replan=${replanCount}`,
  });

  const modes = new Set(ran.executions.map((execution) => execution.dataMode));
  const dataMode = modes.size === 0 ? "none" : modes.size > 1 ? "mixed" : [...modes][0]!;

  const voiced = ran.executions.find((execution) => typeof execution.output.message === "string");
  const shutdownMessage = voiced && !ran.blocked ? String(voiced.output.message) : null;

  return {
    id,
    utterance: text,
    status: ran.blocked ? "failed" : "succeeded",
    dataMode,
    phases,
    plan: composition.steps
      .filter((s) => s.resourceType === "action")
      .map((s) => ({
        actionId: s.resourceId,
        name: s.title,
        reason: s.reason,
      })),
    executions: ran.executions.map((e) => ({
      id: e.id,
      actionId: e.actionId,
      status: e.status,
      outcome: e.outcome,
      verified: e.verified,
      dataMode: e.dataMode,
      output: e.output,
      checks: e.checks,
      evidenceId: e.evidenceId,
      failureReason: e.failureReason,
    })),
    artifacts: ran.artifacts,
    evidenceIds,
    dataPool,
    spineEntered: true,
    spineContextEventId: spine.contextEventId,
    intentPlan: intentPlanSnapshot,
    replanCount,
    trustedAcquisition: trustedAcquisition ?? undefined,
    taskProgress: taskProgressFor({
      status: ran.blocked ? "failed" : "succeeded",
      trustedAcquisition: trustedAcquisition ?? undefined,
      executions: ran.executions,
    }),
    composition: {
      planId: composition.planId,
      discoverySource: composition.discoverySource,
      stepCount: composition.steps.length,
      evidenceId: ran.evidence.id,
      validationErrors: ran.validationErrors,
      workflow: ran.workflow
        ? {
            workflowId: ran.workflow.workflowId,
            status: ran.workflow.status,
            executionMode: ran.workflow.executionMode,
            nodes: ran.workflow.nodes.map((n) => ({
              stepId: n.stepId,
              actionId: n.actionId,
              status: n.status,
              attempts: n.attempts,
            })),
          }
        : undefined,
    },
    message: ran.blocked
      ? `Hub Action Runtime 검증 실패 — ${ran.executions.map((e) => e.failureReason).filter(Boolean).join("; ") || "완료로 처리하지 않았습니다."}`
      : shutdownMessage ??
        `${composition.notes.filter((note) => !note.startsWith("Agent는") && !note.startsWith("Composition")).join(" ")} Hub Discovery → Composition → Runtime. (${dataMode}) evidence=${ran.evidence.id}`,
  };
}

async function runProposedWorkflow(
  id: string,
  utterance: string,
  options: ProductAgentOptions,
  phases: Phase[],
): Promise<ProductAgentRun> {
  const nodes = options.proposedWorkflow ?? [];
  const manifests = new Map<string, Awaited<ReturnType<typeof getExecutableAction>>>();
  for (const node of nodes) {
    if (manifests.has(node.actionId)) continue;
    manifests.set(node.actionId, await getExecutableAction(node.actionId));
  }
  const known = new Map(
    [...manifests.entries()].flatMap(([actionId, manifest]) => (manifest ? [[actionId, manifest] as const] : [])),
  );
  const planId =
    options.proposedPlanId ??
    `plan_proposed_${id.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;
  const built = planFromProposedWorkflow({
    planId,
    utterance,
    nodes,
    manifests: known,
  });
  phases.push({
    id: "validate",
    label: "워크플로 검증",
    status: built.ok ? "done" : "failed",
    detail: built.ok ? `${nodes.length} nodes` : built.errors.join("; "),
  });
  if (!built.ok) {
    return {
      id,
      utterance,
      status: "failed",
      dataMode: "none",
      phases,
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
      spineEntered: true,
      limitations: ["proposed workflow rejected before handlers"],
      message: built.errors.join("; "),
    };
  }
  const ran = await executeCompositionPlan(built.plan, {
    actorId: options.actorId ?? "guest",
    dryRun: options.dryRun !== false,
    confirmDestructive: options.confirmDestructive,
    allowRealShutdown: options.allowRealShutdown,
    allowRealDesktop: options.allowRealDesktop,
    allowRealFiles: options.allowRealFiles,
    allowRealInstall: options.allowRealInstall,
    confirmSoftwareInstall: options.confirmSoftwareInstall,
  });
  const modes = new Set(ran.executions.map((execution) => execution.dataMode));
  const dataMode = modes.size === 0 ? "none" : modes.size > 1 ? "mixed" : [...modes][0]!;
  phases.push({
    id: "runtime",
    label: "실행",
    status: ran.blocked ? "failed" : "done",
    detail: ran.message,
  });
  return {
    id,
    utterance,
    status: ran.blocked ? "failed" : "succeeded",
    dataMode,
    phases,
    plan: built.plan.steps.map((step) => ({
      actionId: step.resourceId,
      name: step.title,
      reason: step.reason,
    })),
    executions: ran.executions.map((execution) => ({
      id: execution.id,
      actionId: execution.actionId,
      status: execution.status,
      outcome: execution.outcome,
      verified: execution.verified,
      dataMode: execution.dataMode,
      output: execution.output,
      checks: execution.checks,
      evidenceId: execution.evidenceId,
      failureReason: execution.failureReason,
    })),
    artifacts: ran.artifacts,
    evidenceIds: ran.evidence?.id ? [ran.evidence.id] : [],
    spineEntered: true,
    limitations: ["proposed workflow uses registry permissions"],
    composition: {
      planId: built.plan.planId,
      discoverySource: built.plan.discoverySource,
      stepCount: built.plan.steps.length,
      evidenceId: ran.evidence?.id ?? "",
      validationErrors: ran.validationErrors,
      workflow: ran.workflow
        ? {
            workflowId: ran.workflow.workflowId,
            status: ran.workflow.status,
            executionMode: ran.workflow.executionMode,
            nodes: ran.workflow.nodes.map((node) => ({
              stepId: node.stepId,
              actionId: node.actionId,
              status: node.status,
              attempts: node.attempts,
            })),
          }
        : undefined,
    },
    message: ran.blocked ? ran.message : `proposed workflow ${built.plan.planId}`,
  };
}
