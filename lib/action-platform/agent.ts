import { composeActionPlan, shapeInputForAction } from "@/lib/action-platform/composer";
import { discoverHubActions, discoverInactiveActions, parseIntent } from "@/lib/action-platform/discovery";
import { runWithLocalHubPolicy } from "@/lib/action-platform/hybrid/local-hub";
import { getExecutableAction } from "@/lib/action-platform/registry";
import { executeAction, recordCapabilityMiss } from "@/lib/action-platform/runtime";
import { newId } from "@/lib/action-platform/store";
import type { Phase, ProductAgentRun } from "@/lib/action-platform/types";
import { validateActionInput } from "@/lib/action-platform/validate";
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

export type ProductAgentOptions = {
  actorId?: string;
  allowActionExecute?: boolean;
  /** User explicitly confirmed destructive Action (e.g. shutdown). */
  confirmDestructive?: boolean;
  /** Default true for shutdown. Real OS power-off needs allowRealShutdown + env. */
  dryRun?: boolean;
  allowRealShutdown?: boolean;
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
  return runWithLocalHubPolicy(includeLocalHub, () => runProductAgentBody(utterance, options));
}

async function runProductAgentBody(
  utterance: string,
  options: ProductAgentOptions,
): Promise<ProductAgentRun> {
  const actorId = options.actorId ?? "guest";
  const id = newId("run");
  const text = utterance.trim();
  const phases: Phase[] = [];

  if (!text) {
    return {
      id,
      utterance,
      status: "failed",
      dataMode: "none",
      phases: [{ id: "intent", label: "목표 분석", status: "failed", detail: "요청이 비어 있습니다." }],
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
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
      ],
      plan: [],
      executions: [],
      artifacts: [],
      evidenceIds: [],
      unifiedDiscover: { hits: shop.hits, note: shop.note },
      message:
        shop.hits.length > 0
          ? `Hub listings (recommend/inquire): ${shop.hits.map((h) => h.title).join(", ")}`
          : shop.note,
    };
  }

  const intent = parseIntent(text);
  phases.push({
    id: "intent",
    label: "목표 분석",
    status: "done",
    detail: `${intent.goal.slice(0, 120)} · tasks=${intent.tasks.length}`,
  });
  phases.push({
    id: "plan",
    label: "작업 분해",
    status: "done",
    detail: intent.tasks.join(" → "),
  });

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

  const hits = await discoverHubActions(text);
  const inactive = await discoverInactiveActions(text);
  const blockedCapability =
    inactive[0] && (!hits[0] || inactive[0].score > hits[0].score) ? inactive[0] : null;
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
        message: `Data Pool verified facts: ${factLine}${derivedLine ? ` · derived: ${derivedLine}` : ""}${
          dataPool!.missing.length ? ` · missing: ${dataPool!.missing.join(", ")}` : ""
        }`,
      };
    }

    const blocked = blockedCapability ?? inactive[0];
    const message = blocked
      ? blocked.deployment === "deleted"
        ? `Hub에서 「${blocked.action.name}」 기능이 삭제되어 실행할 수 없습니다. Runtime은 호출하지 않았습니다.`
        : `Hub에서 「${blocked.action.name}」 기능이 비활성화되어 실행할 수 없습니다. Runtime은 호출하지 않았습니다.`
      : "Hub Registry에 이 요청을 수행할 Action이 없습니다. Studio 코드가 아니라 Hub를 검색했습니다.";
    const evidenceId = await recordCapabilityMiss({
      utterance: text,
      actionId: blocked?.action.id ?? null,
      actionVersion: blocked?.action.version ?? null,
      deployment: blocked?.deployment ?? "missing",
      reason: message,
      adapter: blocked?.action.runtimeRequirements.adapter,
    });
    phases.push({
      id: "discover",
      label: "Hub 검색",
      status: "failed",
      detail: blocked ? `${blocked.action.id}:${blocked.deployment}` : "일치하는 Action이 없습니다.",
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
      message,
    };
  }

  phases.push({
    id: "discover",
    label: "Hub 검색",
    status: "done",
    detail: hits
      .slice(0, 5)
      .map((hit) => `${hit.action.id}(${hit.score})`)
      .join(", "),
  });

  const composition = composeActionPlan(hits);
  phases.push({
    id: "compose",
    label: "조합",
    status: composition.nodes.length > 0 ? "done" : "failed",
    detail: composition.nodes.map((node) => `${node.actionId}[g${node.parallelGroup}]`).join(" → "),
  });

  const groups = [...new Set(composition.nodes.map((node) => node.parallelGroup))].sort((a, b) => a - b);
  const notes: string[] = [...composition.notes];
  const executions: ProductAgentRun["executions"] = [];
  const artifacts: ProductAgentRun["artifacts"] = [];
  const evidenceIds: string[] = [];
  const priorOutputs: Record<string, Record<string, unknown>> = {};
  let blocked = false;
  let schemaFailed = false;
  let permissionFailed = false;

  for (const group of groups) {
    const batch = composition.nodes.filter((node) => node.parallelGroup === group);
    for (const node of batch) {
      const action = await getExecutableAction(node.actionId);
      if (!action) {
        blocked = true;
        notes.push(`unpublished or missing registry entry ${node.actionId}`);
        continue;
      }

      const shaped = shapeInputForAction(action, text, priorOutputs);
      const needsConfirm = action.permissions.some((permission) => permission.requiresConfirmation);
      if (needsConfirm) {
        shaped.input.confirmation = options.confirmDestructive === true;
      }
      notes.push(shaped.note);

      const destructive = action.permissions.some((permission) => permission.destructive);
      if (destructive && options.confirmDestructive !== true) {
        permissionFailed = true;
        blocked = true;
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
          dataMode: action.metadata.dataMode,
          phases,
          plan: composition.nodes.map((planNode) => ({
            actionId: planNode.actionId,
            name: planNode.name,
            reason: planNode.reason,
          })),
          executions: [],
          artifacts: [],
          evidenceIds: [],
          message: `${action.name}은 명시적 확인이 필요합니다. confirmDestructive=true 로 다시 요청하세요. 파괴적 OS 동작의 기본은 Dry Run이며, 실제 실행은 Runtime 승인 게이트가 별도로 필요합니다. 저장되지 않은 작업이 있을 수 있습니다.`,
        };
      }

      const schema = validateActionInput(action, shaped.input);
      if (!schema.ok) {
        schemaFailed = true;
        blocked = true;
        notes.push(`schema blocked ${action.id}: ${schema.errors.join("; ")}`);
        continue;
      }

      const networkOk =
        action.runtimeRequirements.network &&
        !destructive &&
        action.permissions.every((permission) => permission.risk !== "critical");
      const execution = await executeAction(action, shaped.input, {
        actorId,
        recordUsage: true,
        approvedNetwork: networkOk ? true : undefined,
        approvedDestructive: destructive ? options.confirmDestructive === true : undefined,
        dryRun: options.dryRun,
        allowRealShutdown: options.allowRealShutdown,
        idempotencyKey: `${id}:${action.id}:${JSON.stringify(shaped.input)}:${options.dryRun !== false}`,
      });
      priorOutputs[action.id] = execution.output;
      if (execution.evidenceId) evidenceIds.push(execution.evidenceId);
      executions.push({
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
      });
      if (execution.checks.some((check) => check.rule === "permission" && !check.passed)) {
        permissionFailed = true;
      }
      const acceptedWithoutFile = execution.verified && execution.output.accepted === true;
      if (execution.verified && (execution.artifactFileName || acceptedWithoutFile)) {
        if (execution.artifactFileName) {
          artifacts.push({
            executionId: execution.id,
            fileName: execution.artifactFileName,
            href: `/api/platform/executions/${execution.id}/artifact`,
          });
        }
      } else {
        blocked = true;
      }
    }
  }

  phases.push({
    id: "schema",
    label: "Schema",
    status: schemaFailed ? "failed" : "done",
    detail: schemaFailed ? "Input Schema 검증 실패로 Runtime 전 차단" : "Input Schema 통과",
  });
  phases.push({
    id: "permission",
    label: "권한",
    status: permissionFailed ? "failed" : "done",
    detail: permissionFailed ? "권한이 거절되었습니다." : "Runtime permission 통과",
  });
  phases.push({
    id: "execute",
    label: "Runtime 실행",
    status: blocked && executions.length === 0 ? "failed" : blocked ? "failed" : "done",
    detail:
      executions.map((execution) => `${execution.actionId}:${execution.outcome}`).join(", ") ||
      "실행되지 않음",
  });
  phases.push({
    id: "verify",
    label: "검증",
    status: blocked ? "failed" : "done",
    detail: blocked
      ? executions.map((execution) => execution.failureReason ?? "unverified").join("; ") || "검증 실패"
      : "Verification + Evidence 확인 (전원 차단 완료 ≠ 명령 접수)",
  });
  phases.push({
    id: "outcome",
    label: "결과",
    status: blocked ? "failed" : "done",
    detail: blocked
      ? "성공으로 표시하지 않습니다."
      : `${artifacts.length}개 산출물 · evidence=${evidenceIds.length}`,
  });

  const modes = new Set(executions.map((execution) => execution.dataMode));
  const dataMode = modes.size === 0 ? "none" : modes.size > 1 ? "mixed" : [...modes][0]!;

  const voiced = executions.find((execution) => typeof execution.output.message === "string");
  const shutdownMessage = voiced && !blocked ? String(voiced.output.message) : null;

  return {
    id,
    utterance: text,
    status: blocked ? "failed" : "succeeded",
    dataMode,
    phases,
    plan: composition.nodes.map((node) => ({
      actionId: node.actionId,
      name: node.name,
      reason: node.reason,
    })),
    executions,
    artifacts,
    evidenceIds,
    dataPool,
    message: blocked
      ? `Hub Action Runtime 검증 실패 — ${executions.map((e) => e.failureReason).filter(Boolean).join("; ") || "완료로 처리하지 않았습니다."}`
      : shutdownMessage ??
        `${notes.filter((note) => !note.startsWith("Agent는")).join(" ")} Hub Registry → Runtime으로 실행했습니다. (${dataMode})`,
  };
}
