export type ProjectFile = { path: string; contents: string };

export type AgentMode = "normal" | "rimvio_guide" | "debug" | "review";

export type ModelFamily = "auto" | "openai" | "anthropic" | "gemini" | "xai";

export type RailId = "explorer" | "workspace" | "ai" | "debug" | "deploy" | "analytics" | "settings";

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

export type ConsoleTab = "terminal" | "problems" | "output" | "debug";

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
  selectedProvider?: string | null;
  selectedModel?: string | null;
};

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
  if (path.endsWith(".ts") || path.endsWith(".tsx")) return "typescript";
  if (path.endsWith(".js") || path.endsWith(".jsx")) return "javascript";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".html")) return "html";
  return "plaintext";
}
