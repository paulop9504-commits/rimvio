export type {
  CompositionPlan,
  CompositionStep,
  CompositionEvidenceRecord,
  CompositionValidation,
  IoMapping,
  RelationKind,
} from "@/lib/resource-composition/types";
export { validateCompositionPlan, validateCompositionDag } from "@/lib/resource-composition/validate";
export { composeFromDiscovery } from "@/lib/resource-composition/compose";
export { executeCompositionPlan } from "@/lib/resource-composition/execute";
export {
  addCompositionStep,
  connectCompositionSteps,
  disconnectCompositionSteps,
  emptyCompositionPlan,
  ensurePlanLayout,
  layoutCompositionSteps,
  moveCompositionStep,
  removeCompositionStep,
  recomputeParallelGroups,
} from "@/lib/resource-composition/graph-editor";
export {
  writeCompositionEvidence,
  readCompositionEvidence,
  evidenceStubFromPlan,
} from "@/lib/resource-composition/evidence";
export {
  putResourceRelation,
  listResourceRelations,
  findAlternativeResourceIds,
} from "@/lib/resource-composition/alternatives";
