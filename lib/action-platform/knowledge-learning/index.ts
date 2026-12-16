export type * from "@/lib/action-platform/knowledge-learning/types";
export { maskSecretsAndPii, redactObject } from "@/lib/action-platform/knowledge-learning/redact";
export { extractKnowledge, needsConfirmationFields } from "@/lib/action-platform/knowledge-learning/extract";
export {
  analyzeDependencies,
  bindHarness,
  decomposeIntoActions,
  findReusableHubAction,
} from "@/lib/action-platform/knowledge-learning/decompose";
export {
  generateActionCode,
  generateActionTests,
  runMockCandidateTest,
  runRealCandidateTest,
} from "@/lib/action-platform/knowledge-learning/generate";
export {
  cancelKnowledgeJob,
  createKnowledgeRecord,
  ingestKnowledgeInput,
  runKnowledgePipeline,
  tickKnowledgeWorker,
  type KnowledgePipelineHooks,
} from "@/lib/action-platform/knowledge-learning/pipeline";
export {
  approveKnowledge,
  buildManifestFromCandidate,
  publishApprovedKnowledge,
  rejectKnowledge,
} from "@/lib/action-platform/knowledge-learning/promote";
export {
  clearKnowledgeLearningForTests,
  listKnowledgeForProject,
  loadKnowledgeRecord,
  saveKnowledgeRecord,
} from "@/lib/action-platform/knowledge-learning/store";
