export type {
  ActionManifest,
  ActionRole,
  CodingAgentResult,
  EvidenceRecord,
  ExecutionOutcome,
  ExecutionRecord,
  ProductAgentRun,
  StudioProject,
} from "@/lib/action-platform/types";
export { ACTION_ROLES, inferActionRole, preferredRolesForUtterance } from "@/lib/action-platform/action-role";
export { validateActionManifest, validateActionInput } from "@/lib/action-platform/validate";
export {
  listActions,
  getAction,
  publishAction,
  fileActionRegistry,
  createMemoryActionRegistry,
  DB_ACTION_REGISTRY,
  listExecutableActions,
  getExecutableAction,
  setActionDeployment,
  getActionDeployment,
} from "@/lib/action-platform/registry";
export type { ActionRegistryPort } from "@/lib/action-platform/registry";
export {
  publishReleasePackage,
  validateReleaseBundle,
  hydratePublishedReleaseHandlers,
  installReleasePackageRuntime,
  uninstallReleasePackageRuntime,
} from "@/lib/action-platform/release-package";
export {
  executeAction,
  authorizeAction,
  readExecution,
  readEvidence,
  artifactPath,
  redactForEvidence,
  recordCapabilityMiss,
  resetRuntimeDispatchCount,
  readRuntimeDispatchCount,
} from "@/lib/action-platform/runtime";
export {
  registerActionHandler,
  unregisterActionHandler,
  getActionHandler,
  clearActionHandlers,
  listRegisteredActionHandlerIds,
} from "@/lib/action-platform/runtime-handlers";
export type { RegisteredActionHandler } from "@/lib/action-platform/runtime-handlers";
export { runProductAgent } from "@/lib/action-platform/agent";
export type { ProductAgentOptions } from "@/lib/action-platform/agent";
export { buildCapabilityNeedHint } from "@/lib/action-platform/capability-miss";
export type { CapabilityNeedHint } from "@/lib/action-platform/capability-miss";
export { scoreSchemaAgainstIntent, scoreProducerConsumerSchema } from "@/lib/action-platform/discovery-schema";
export {
  FILE_WRITE_ACTION_ID,
  buildFileWriteManifest,
  installFileWriteHubPackage,
  DESKTOP_PAINT_DRAW_ACTION_ID,
  buildDesktopPaintDrawManifest,
  installDesktopPaintDrawHubPackage,
  CODE_SANDBOX_ACTION_ID,
  buildCodeSandboxManifest,
  installCodeSandboxHubPackage,
} from "@/lib/action-platform/hub-packages";
export {
  runCodeSandbox,
  assertSandboxSource,
} from "@/lib/action-platform/code-sandbox";
export {
  resolvePaintMode,
  runWindowsPaint,
  buildPaintBmp,
  buildPaintSvg,
} from "@/lib/action-platform/windows-paint";
export {
  parseIntent,
  discoverHubActions,
  discoverInactiveActions,
  isShutdownUtterance,
  looksLikeInventedActionId,
} from "@/lib/action-platform/discovery";
export type { IntentPlan, DiscoveryHit } from "@/lib/action-platform/discovery";
export {
  buildDiscoveryDocument,
  cosineSimilarity,
  embedBag,
  normalizeTags,
  DISCOVERY_EMBED_DIM,
  DISCOVERY_EMBED_VERSION,
} from "@/lib/action-platform/discovery-embed";
export { resolveShutdownMode, runWindowsShutdown, WINDOWS_SHUTDOWN_FIXED } from "@/lib/action-platform/windows-shutdown";
export {
  parseCompanyNames,
  resolveStockQuoteProvider,
  createMockStockQuoteProvider,
  createYahooStockQuoteProvider,
  createAlphaVantageStockQuoteProvider,
} from "@/lib/action-platform/providers/stock-quote";
export {
  composeActionPlan,
  schemasCompatible,
  shapeInputForAction,
} from "@/lib/action-platform/composer";
export { usageStats, creatorContributions } from "@/lib/action-platform/usage";
export {
  createProject,
  listProjects,
  getProject,
  listProjectFiles,
  writeProjectFile,
  deleteProject,
  runCodingAgent,
  inspectProject,
  publishProject,
  latestRelease,
} from "@/lib/action-platform/studio";
export {
  startCodingAgentTask,
  listToolCatalog,
  loadTask,
  listTasksForProject,
  listEvents,
  pauseTask,
  resumeTask,
  cancelTask,
  switchTaskModel,
} from "@/lib/action-platform/coding-agent";
export {
  listRegistryModels,
  listProviderKeyStatuses,
  validateProvider,
  resolveTaskModelSelection,
} from "@/lib/action-platform/llm";
export {
  resolveRuntimeAdapter,
  resolveCapabilityOrExplain,
  listLocalHubActions,
  listExecutableLocalHubActions,
  getLocalHubEntry,
  putLocalHubAction,
  publishLocalHubReleasePackage,
  setLocalHubDeployment,
  removeLocalHubAction,
  importCloudActionToLocal,
  hydrateLocalHubHandlers,
  shouldIncludeLocalHub,
  runWithLocalHubPolicy,
  detectEnvironment,
} from "@/lib/action-platform/hybrid";
