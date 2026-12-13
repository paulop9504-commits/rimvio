import { listProjectFiles } from "@/lib/action-platform/studio";
import type { AgentTask } from "@/lib/action-platform/coding-agent/types";

export type ProjectIndex = {
  projectId: string;
  files: Array<{ path: string; bytes: number; preview: string }>;
  hasActionJson: boolean;
  hasHandler: boolean;
  hasReadme: boolean;
  hasPackageJson: boolean;
  hasTsconfig: boolean;
  patterns: string[];
};

export async function buildProjectIndex(projectId: string): Promise<ProjectIndex> {
  const files = await listProjectFiles(projectId);
  const entries = files.map((file) => ({
    path: file.path,
    bytes: Buffer.byteLength(file.contents, "utf8"),
    preview: file.contents.slice(0, 240),
  }));
  return {
    projectId,
    files: entries,
    hasActionJson: entries.some((file) => file.path === "action.json"),
    hasHandler: entries.some((file) => file.path === "handler.ts" || file.path.endsWith("/index.ts")),
    hasReadme: entries.some((file) => file.path.toLowerCase() === "readme.md"),
    hasPackageJson: entries.some((file) => file.path === "package.json"),
    hasTsconfig: entries.some((file) => file.path === "tsconfig.json"),
    patterns: detectPatterns(entries.map((file) => file.path)),
  };
}

function detectPatterns(paths: string[]): string[] {
  const patterns: string[] = [];
  if (paths.includes("action.json")) patterns.push("declarative-action-json");
  if (paths.some((path) => path.startsWith("src/actions/"))) patterns.push("sdk-action-tree");
  if (paths.some((path) => path.endsWith(".tsx"))) patterns.push("react-preview");
  return patterns;
}

export async function buildAgentContext(task: AgentTask): Promise<{
  index: ProjectIndex;
  relatedFiles: Array<{ path: string; contents: string }>;
  summary: string;
}> {
  const index = await buildProjectIndex(task.projectId);
  const all = await listProjectFiles(task.projectId);
  const relatedNames = new Set<string>([
    "action.json",
    "handler.ts",
    "README.md",
    "test.json",
    "rimvio.config.ts",
    "guide.md",
    ...task.modifiedFiles,
    ...task.createdFiles,
  ]);
  const relatedFiles = all.filter((file) => relatedNames.has(file.path) || /action|schema|verify|runtime/i.test(file.path));
  const summary = [
    `files=${index.files.length}`,
    `patterns=${index.patterns.join(",") || "none"}`,
    `mode=${task.mode}`,
    `errors=${task.errorHistory.length}`,
    `repairs=${task.repairAttempts.length}`,
    `iteration=${task.iteration}/${task.maxIterations}`,
  ].join(" · ");
  return { index, relatedFiles, summary };
}

export function fingerprintError(message: string, file?: string): string {
  const normalized = message.replace(/\s+/g, " ").trim().slice(0, 160).toLowerCase();
  return `${file ?? "*"}::${normalized}`;
}
