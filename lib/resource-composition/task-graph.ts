/**
 * Phase 1 Task Graph — Intent Needs → unbound steps → Discovery bind.
 * Does not invent Action ids. Binding uses Hub Discovery hits only.
 */
import type { DiscoveryHit, IntentPlan } from "@/lib/action-platform/discovery";
import { newId } from "@/lib/action-platform/ids";
import type {
  CompositionPlan,
  CompositionStep,
  StepCapabilityNeed,
} from "@/lib/resource-composition/types";

function domainFromNeeds(needs: string[]): string {
  if (needs.some((n) => n.includes("desktop") || n === "interact")) return "desktop";
  if (needs.some((n) => ["commerce", "price"].includes(n))) return "commerce";
  if (needs.some((n) => ["market_data", "research", "financial", "news"].includes(n))) {
    return "research";
  }
  if (needs.some((n) => n.includes("shutdown") || n === "system")) return "system";
  if (needs.some((n) => ["xlsx", "office"].includes(n))) return "office";
  return needs[0] ?? "general";
}

function intentLabel(needs: string[], domain: string): string {
  if (needs.includes("desktop_drawing")) return "desktop_drawing";
  if (needs.includes("system_shutdown")) return "system_shutdown";
  if (needs.includes("price") || needs.includes("commerce")) return "price_compare_or_shop";
  if (needs.includes("market_data") || needs.includes("research")) return "market_research_report";
  if (needs.includes("text_stats") || needs.includes("analysis")) return "text_or_data_analysis";
  if (needs.includes("xlsx") || needs.includes("office")) return "office_artifact";
  return `${domain}_capability`;
}

/** Build unbound Task Graph from IntentPlan — resourceId empty until Discovery binds. */
export function buildTaskGraphFromIntent(
  intent: IntentPlan,
  utterance: string,
): CompositionPlan {
  const domain = domainFromNeeds(intent.needs);
  const capabilityNeed: StepCapabilityNeed = {
    intent: intentLabel(intent.needs, domain),
    domain,
    needs: intent.needs,
    preferredRoles: intent.preferredRoles,
    requiredOutputs: intent.outputs,
  };

  const steps: CompositionStep[] = intent.tasks.map((task, index) => ({
    stepId: `need_${index + 1}`,
    resourceId: "",
    resourceVersion: null,
    resourceType: "action",
    title: task,
    consumeMode: "invoke",
    dependsOn: index > 0 ? [`need_${index}`] : [],
    inputMapping: [],
    outputKeys: intent.outputs,
    inputContract: Object.keys(intent.constraints),
    outputContract: intent.outputs,
    runtime: null,
    permission: {
      requiresConfirmation: intent.constraints.destructive === "true",
      destructive: intent.constraints.destructive === "true",
      risk: intent.constraints.destructive === "true" ? "critical" : null,
    },
    verification: intent.successCriteria,
    recovery: { allowRetry: true, alternativeResourceIds: [] },
    capabilityNeed,
    bindingStatus: "unbound",
    parallelGroup: 0,
    reason: `intent need · ${capabilityNeed.intent}`,
  }));

  return {
    planId: newId("cplan"),
    utterance,
    steps,
    notes: [
      "Task Graph from IntentPlan — unbound until Hub Discovery binds resourceId@version.",
      `needs=${intent.needs.join(",")}`,
      `outputs=${intent.outputs.join(",")}`,
    ],
    schemaWarnings: [],
    discoverySource: "action_registry",
    intentSnapshot: {
      goal: intent.goal,
      tasks: intent.tasks,
      needs: intent.needs,
      outputs: intent.outputs,
      successCriteria: intent.successCriteria,
    },
    replanCount: 0,
  };
}

/**
 * Annotate a Discovery-composed plan with Intent capability needs + versions.
 * Binding source of truth remains Discovery hits (composeFromDiscovery).
 */
export function annotatePlanWithIntent(
  plan: CompositionPlan,
  intent: IntentPlan,
): CompositionPlan {
  const domain = domainFromNeeds(intent.needs);
  const capabilityNeed: StepCapabilityNeed = {
    intent: intentLabel(intent.needs, domain),
    domain,
    needs: intent.needs,
    preferredRoles: intent.preferredRoles,
    requiredOutputs: intent.outputs,
  };

  return {
    ...plan,
    intentSnapshot: {
      goal: intent.goal,
      tasks: intent.tasks,
      needs: intent.needs,
      outputs: intent.outputs,
      successCriteria: intent.successCriteria,
    },
    replanCount: plan.replanCount ?? 0,
    steps: plan.steps.map((step) => {
      if (step.resourceType !== "action") {
        return {
          ...step,
          bindingStatus: step.resourceId ? "bound" : "unbound",
          inputContract: step.inputContract ?? [],
          outputContract: step.outputContract ?? step.outputKeys,
        };
      }
      return {
        ...step,
        resourceVersion: step.resourceVersion ?? null,
        capabilityNeed: step.capabilityNeed ?? capabilityNeed,
        bindingStatus: step.resourceId ? ("bound" as const) : ("unbound" as const),
        inputContract: step.inputContract ?? [],
        outputContract: step.outputContract ?? step.outputKeys,
        verification:
          step.verification.length > 0 ? step.verification : intent.successCriteria,
      };
    }),
    notes: [
      ...plan.notes,
      `Phase1 intent annotated · domain=${domain} · roles=${intent.preferredRoles.join("|") || "none"}`,
    ],
  };
}

/**
 * Fill unbound action steps from Discovery hits (id@version).
 * Does not invent ids — only uses hit.action.id / version.
 */
export function bindDiscoveryToTaskGraph(
  unbound: CompositionPlan,
  actionHits: DiscoveryHit[],
): CompositionPlan {
  if (actionHits.length === 0) {
    return {
      ...unbound,
      steps: unbound.steps.map((step) =>
        step.resourceType === "action"
          ? { ...step, bindingStatus: "miss" as const, resourceId: "", resourceVersion: null }
          : step,
      ),
      notes: [...unbound.notes, "Discovery empty — all action steps marked miss"],
    };
  }

  const steps: CompositionStep[] = [];
  let hitIndex = 0;
  for (const step of unbound.steps) {
    if (step.resourceType !== "action" || step.bindingStatus === "bound") {
      steps.push(step);
      continue;
    }
    const hit = actionHits[Math.min(hitIndex, actionHits.length - 1)]!;
    hitIndex += 1;
    steps.push({
      ...step,
      resourceId: hit.action.id,
      resourceVersion: hit.action.version,
      title: hit.action.name,
      runtime: hit.action.runtimeRequirements.adapter,
      outputKeys: Object.keys(hit.action.outputSchema.properties ?? {}),
      outputContract: Object.keys(hit.action.outputSchema.properties ?? {}),
      inputContract: hit.action.inputSchema.required ?? Object.keys(hit.action.inputSchema.properties ?? {}),
      permission: {
        requiresConfirmation: hit.action.permissions.some((p) => p.requiresConfirmation),
        destructive: hit.action.permissions.some((p) => p.destructive),
        risk:
          hit.action.permissions.find((p) => p.risk)?.risk ??
          (hit.action.permissions.some((p) => p.destructive) ? "critical" : null),
      },
      verification:
        hit.action.evidence.required.length > 0
          ? hit.action.evidence.required
          : step.verification,
      bindingStatus: "bound",
      reason: `${step.reason} → bound ${hit.action.id}@${hit.action.version} score=${hit.score}`,
    });
  }

  return {
    ...unbound,
    steps,
    notes: [
      ...unbound.notes,
      `bound ${steps.filter((s) => s.bindingStatus === "bound").length} step(s) from Discovery`,
    ],
  };
}

/** Stamp resourceVersion onto composeFromDiscovery steps from hits. */
export function stampResourceVersions(
  plan: CompositionPlan,
  actionHits: DiscoveryHit[],
): CompositionPlan {
  const byId = new Map(actionHits.map((h) => [h.action.id, h.action.version]));
  return {
    ...plan,
    steps: plan.steps.map((step) => {
      if (step.resourceType !== "action" || !step.resourceId) return step;
      const version = byId.get(step.resourceId) ?? step.resourceVersion ?? null;
      return {
        ...step,
        resourceVersion: version,
        bindingStatus: "bound" as const,
      };
    }),
  };
}
