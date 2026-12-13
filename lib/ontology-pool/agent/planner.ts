import { traverseOntology } from "@/lib/ontology-pool/traverse";
import type { OntologyDefinition, OntologyRelationKind } from "@/lib/ontology-pool/types";
import type { OntologyAgentPlan, OntologyPlanStep, OntologyResolveResult } from "@/lib/ontology-pool/agent/types";
import { newId } from "@/lib/action-platform/store";

export function buildOntologyPlan(
  utterance: string,
  def: OntologyDefinition,
  resolve: OntologyResolveResult,
): OntologyAgentPlan {
  const kinds = resolve.focusRelationKinds as OntologyRelationKind[];
  const traverse = traverseOntology(def, resolve.seedEntityIds, 4, {
    relationKinds: kinds.length > 0 ? kinds : undefined,
  });

  const steps: OntologyPlanStep[] = [
    {
      id: "intent",
      kind: "intent",
      status: "done",
      detail: resolve.goalSummary,
    },
    {
      id: "traverse",
      kind: "ontology_traverse",
      status: "done",
      detail: `entities=${traverse.entityIds.length} relations=${traverse.relationIds.length}`,
      entityIds: traverse.entityIds,
    },
  ];

  for (const entityId of traverse.entityIds) {
    const entity = def.entities.find((row) => row.id === entityId);
    const metrics = entity?.properties.filter((p) => p.dataType === "number").map((p) => p.id) ?? [];
    steps.push({
      id: `data_${entityId}`,
      kind: "data_discover",
      status: "pending",
      detail: `discover metrics for ${entity?.label ?? entityId}`,
      entityIds: [entityId],
      missing: metrics.length === 0 ? ["no_numeric_properties"] : undefined,
    });
  }

  steps.push(
    {
      id: "formula_discover",
      kind: "formula_discover",
      status: "pending",
      detail: "search Formula Pool for delay / throughput metrics",
    },
    {
      id: "action_discover",
      kind: "action_discover",
      status: "pending",
      detail: "search Action Registry (permission-gated)",
    },
    {
      id: "verify",
      kind: "verify",
      status: "pending",
      detail: "cross-check data + deterministic formula outputs",
    },
    {
      id: "project",
      kind: "project",
      status: "pending",
      detail: "build user-facing projection",
    },
  );

  return {
    planId: newId("oplan"),
    resolve,
    traverse: { ...traverse, severity: resolve.unmatchedTerms.length ? "warn" : "info" },
    steps,
  };
}