import type { Phase, ProductAgentRun } from "@/lib/action-platform/types";
import { loadOntologyRegistry, getOntologyFromRegistry } from "@/lib/ontology-pool/agent/registry";
import { resolveOntologyIntent } from "@/lib/ontology-pool/agent/resolver";
import { buildOntologyPlan } from "@/lib/ontology-pool/agent/planner";
import { executeOntologyPlan } from "@/lib/ontology-pool/agent/plan-executor";
import { writeOntologyPlanEvidence } from "@/lib/ontology-pool/agent/evidence";

export type OntologyPlanRunResult = { handled: boolean; run?: ProductAgentRun };

export function utteranceNeedsOntologyPlan(utterance: string): boolean {
  return /원인|지연|납기|생산\s*지연|delay|due\s*risk|analyze/i.test(utterance);
}

export async function tryOntologyAwarePlan(
  utterance: string,
  runId: string,
  options?: { allowActionExecute?: boolean },
): Promise<OntologyPlanRunResult> {
  if (!utteranceNeedsOntologyPlan(utterance)) return { handled: false };

  const registry = await loadOntologyRegistry();
  const resolve = resolveOntologyIntent(utterance, registry);
  if (!resolve) return { handled: false };

  const def = await getOntologyFromRegistry(resolve.ontologyId, resolve.ontologyVersion);
  if (!def) {
    return {
      handled: true,
      run: failRun(runId, utterance, `ontology not in registry: ${resolve.ontologyId}@${resolve.ontologyVersion}`),
    };
  }

  const plan = buildOntologyPlan(utterance, def, resolve);
  const executed = await executeOntologyPlan(plan, def, {
    utterance,
    allowActionExecute: options?.allowActionExecute,
  });

  const evidence = await writeOntologyPlanEvidence({
    planId: plan.planId,
    ontologyId: def.id,
    ontologyVersion: def.version,
    utterance,
    traverse: plan.traverse,
    steps: executed.steps,
    dataFactIds: executed.dataFactIds,
    formulaEvidenceIds: executed.formulaEvidenceIds,
    missing: executed.missing,
    verified: executed.verified,
    projection: executed.projection,
  });

  const phases: Phase[] = executed.steps.map((step) => ({
    id: step.id,
    label: step.kind,
    status: step.status === "done" ? "done" : step.status === "failed" ? "failed" : "skipped",
    detail: step.detail,
  }));

  const message = [
    `Ontology ${def.id}@${def.version}`,
    `traverse: ${plan.traverse.entityIds.join(" → ")}`,
    ...executed.projection.causes.map((line) => `cause: ${line}`),
    executed.projection.dueRisk ? `due: ${executed.projection.dueRisk}` : "",
    `missing=${executed.missing.length}`,
    executed.verified ? "verified" : "partial",
  ]
    .filter(Boolean)
    .join(" | ");

  return {
    handled: true,
    run: {
      id: runId,
      utterance,
      status: resolve.unmatchedTerms.length > 0 ? "failed" : "succeeded",
      dataMode: executed.dataFactIds.length > 0 ? "live" : "none",
      phases,
      plan: executed.steps
        .filter((step) => step.kind === "formula_discover" || step.kind === "action_discover")
        .map((step) => ({
          actionId: step.kind,
          name: step.kind,
          reason: step.detail,
        })),
      executions: [],
      artifacts: [],
      evidenceIds: [evidence.id],
      ontologyPlan: {
        planId: plan.planId,
        ontologyId: def.id,
        ontologyVersion: def.version,
        traverse: plan.traverse,
        evidenceId: evidence.id,
        missing: executed.missing,
        projection: executed.projection,
      },
      message,
    },
  };
}

function failRun(runId: string, utterance: string, message: string): ProductAgentRun {
  return {
    id: runId,
    utterance,
    status: "failed",
    dataMode: "none",
    phases: [{ id: "ontology", label: "Ontology Plan", status: "failed", detail: message }],
    plan: [],
    executions: [],
    artifacts: [],
    evidenceIds: [],
    message,
  };
}