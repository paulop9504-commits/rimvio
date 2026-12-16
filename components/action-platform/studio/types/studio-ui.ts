import { studioFileLanguage } from "@/lib/action-platform/studio-file-language";

export type ProjectFile = { path: string; contents: string };

export type AgentMode = "normal" | "rimvio_guide" | "debug" | "review";

export type ModelFamily = "auto" | "openai" | "anthropic" | "gemini" | "xai";

export type RailId =
  | "explorer"
  | "workspace"
  | "ai"
  | "intelligence"
  | "debug"
  | "deploy"
  | "analytics"
  | "settings";

/** Center pane mode — resource kind overrides file editor. */
export type WorkspaceKind =
  | "code"
  | "data"
  | "schema"
  | "ontology"
  | "formula"
  | "simulation"
  | "composer"
  | "action";

export type StudioWorkspaceTab = "data" | "schema" | "ontology" | "formula" | "simulation" | "action" | "composer";

export const STUDIO_ACTIVE_PACKAGE_KEY = "rimvio-studio-active-package-id";

export function workspaceKindFromTab(tab: StudioWorkspaceTab): WorkspaceKind {
  switch (tab) {
    case "data":
      return "data";
    case "schema":
      return "schema";
    case "ontology":
      return "ontology";
    case "formula":
      return "formula";
    case "simulation":
      return "simulation";
    case "action":
      return "action";
    case "composer":
      return "composer";
  }
}

export function workspaceKindForResource(resource: {
  pool: string;
} | null): WorkspaceKind {
  if (!resource) return "code";
  switch (resource.pool) {
    case "data":
    case "source":
      return "data";
    case "knowledge":
      return "schema";
    case "ontology":
      return "ontology";
    case "formula":
      return "formula";
    case "workflow":
      return "simulation";
    default:
      return "code";
  }
}

export type PreviewTab = "preview" | "docs" | "analytics";

export type ConsoleTab = "terminal" | "output" | "tests" | "problems" | "build" | "logs" | "debug";

export type TreeNode = { name: string; path?: string; children?: TreeNode[] };

export type ReleaseInfo = {
  id: string;
  readyToPublish: boolean;
  verified: boolean;
  version?: string;
} | null;

export type TaskSummary = {
  id: string;
  status: string;
  stage: string;
  mode: AgentMode;
  message: string;
  iteration: number;
  repairAttempts: number;
  toolCalls: number;
  executionPlan: Array<{ id: string; title: string; status: string; detail?: string }>;
  modifiedFiles: string[];
  createdFiles: string[];
  guideline: { passed: boolean; issues: string[] } | null;
  verificationResults?: {
    verified?: boolean;
    output?: Record<string, unknown>;
    checks?: Array<{ rule: string; passed: boolean; detail: string }>;
  } | null;
  releaseId: string | null;
  modelSelectionReason?: string | null;
  llmUsed?: boolean;
  terminalLog?: string | null;
  approvals?: Array<{
    id: string;
    message: string;
    status: string;
    kind?: string;
    tool?: string;
    input?: Record<string, unknown>;
    resolvedAt?: string | null;
    consumed?: boolean;
  }>;
  selectedProvider?: string | null;
  selectedModel?: string | null;
  harnessPhase?: string | null;
  reasoning?: {
    lastDecision?: string;
    lastDecisionReason?: string;
    planSummary?: string;
    selectedTools?: string[];
  } | null;
  selfCorrection?: {
    active?: boolean;
    message?: string | null;
    attempt?: number;
    maxAttempts?: number;
    beforeSnapshotId?: string | null;
    lastFailure?: {
      type?: string;
      message?: string;
      severity?: string;
      retryable?: boolean;
      recoverable?: boolean;
      evidenceRefs?: string[];
    } | null;
    lastAnalysis?: {
      detectedProblem?: string;
      probableRootCause?: string;
      supportingEvidence?: string[];
      confidence?: number;
      affectedComponent?: string;
      proposedCorrection?: string;
      correctionRisk?: string;
    } | null;
    lastPlan?: {
      strategy?: string;
      reason?: string;
      risk?: string;
      requiresApproval?: boolean;
      steps?: string[];
    } | null;
    memory?: Array<{ id: string; type: string; cause: string; method: string; result: string; at: string }>;
  } | null;
  toolExecutions?: Array<{
    executionId: string;
    toolId: string;
    status: string;
    inputSummary: string;
    error: string | null;
    evidenceRefs: string[];
    durationMs: number;
  }>;
};

export function harnessPhaseLabel(phase: string | null | undefined): string {
  switch (phase) {
    case "planning":
      return "계획";
    case "retrieving_context":
      return "맥락";
    case "executing_tool":
      return "도구 실행";
    case "observing":
      return "관찰";
    case "evaluating":
      return "판단";
    case "recovering":
      return "복구";
    case "awaiting_approval":
      return "승인 대기";
    case "completed":
      return "완료";
    case "failed":
      return "실패";
    case "cancelled":
      return "중단";
    default:
      return phase ?? "대기";
  }
}

export type ChatMessage = { role: "user" | "assistant"; text: string };

export function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const filePath of paths) {
    const parts = filePath.split("/");
    let level = root;
    parts.forEach((part, index) => {
      const isFile = index === parts.length - 1;
      let node = level.find((item) => item.name === part && Boolean(item.path) === isFile);
      if (!node) {
        node = isFile ? { name: part, path: filePath } : { name: part, children: [] };
        level.push(node);
      }
      if (!isFile) {
        node.children ??= [];
        level = node.children;
      }
    });
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      const aDir = Boolean(a.children);
      const bDir = Boolean(b.children);
      if (aDir !== bDir) return aDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    nodes.forEach((node) => {
      if (node.children) sortNodes(node.children);
    });
  };
  sortNodes(root);
  return root;
}

export function languageFromPath(path: string): string {
  return studioFileLanguage(path).language;
}
