export type * from "@/lib/action-platform/action-composition/types";
export { buildCompositionCatalog, catalogEntryFromManifest, capabilitiesFromManifest } from "@/lib/action-platform/action-composition/catalog";
export { enqueueComposition } from "@/lib/action-platform/action-composition/enqueue";
export {
  approveCompositionRun,
  cancelCompositionRun,
  clarifyCompositionRun,
} from "@/lib/action-platform/action-composition/control";
export {
  approvalReasonsFor,
  buildNodeInput,
  executeCompositionRun,
  type CompositionExecDeps,
  type CompositionGateOutcome,
  type CompositionNetworkGate,
} from "@/lib/action-platform/action-composition/execute";
export {
  clearCompositionRunsForTests,
  listCompositionRunsForProject,
  loadCompositionRun,
  saveCompositionRun,
} from "@/lib/action-platform/action-composition/store";
export {
  buildCompositionPlan,
  createCompositionRun,
  decideReplan,
  discoverActions,
  observeCompositionStep,
  optimizePlan,
  planComposition,
  rankWithTrust,
  resolveDependencies,
  understandGoal,
  verifyComposition,
  type CompositionCatalogEntry,
} from "@/lib/action-platform/action-composition/engine";
