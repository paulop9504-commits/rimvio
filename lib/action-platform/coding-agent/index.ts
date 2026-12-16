export type {
  AgentEvent,
  AgentMode,
  AgentTask,
  AgentTaskStatus,
  AgentToolName,
  AgentLoopStage,
  ReasoningDecision,
  ToolExecutionResult,
} from "@/lib/action-platform/coding-agent/types";
export { listToolCatalog, listRegisteredToolSpecs, executeTool } from "@/lib/action-platform/coding-agent/tools";
export {
  buildToolCallingSpec,
  getToolCallingSpec,
  validateToolInput,
} from "@/lib/action-platform/coding-agent/tool-spec";
export {
  decideNextStep,
  analyzeGoal,
  emptyReasoningState,
} from "@/lib/action-platform/coding-agent/reasoning-loop";
export {
  detectFailure,
  analyzeRootCause,
  planCorrection,
  applyControlledCorrection,
  runRegressionChecks,
  restorePreChange,
  emptySelfCorrectionState,
} from "@/lib/action-platform/coding-agent/self-correction";
export {
  runAgentHarness,
  decideToolPermission,
  stripToolPrivileges,
  emptyHarnessState,
} from "@/lib/action-platform/coding-agent/harness";
export { createGatewayHarnessAdapter } from "@/lib/action-platform/coding-agent/llm-loop";
export {
  loadTask,
  listTasksForProject,
  listEvents,
  saveTask,
  saveHarnessEvidence,
} from "@/lib/action-platform/coding-agent/task-store";
export {
  startCodingAgentTask,
  executeQueuedCodingAgentTask,
  pauseTask,
  resumeTask,
  resolveApproval,
  resolveApprovalDecision,
  cancelTask,
  restoreCheckpoint,
  runCodingAgentViaOrchestrator,
  switchTaskModel,
} from "@/lib/action-platform/coding-agent/orchestrator";
export {
  enqueueCodingAgentTask,
  tickStudioJobWorker,
  loadStudioJob,
  toStudioPollStatus,
} from "@/lib/action-platform/coding-agent/async-job";
export { planMultiFileDevelopment, MULTI_FILE_CYCLE } from "@/lib/action-platform/coding-agent/multi-file";
