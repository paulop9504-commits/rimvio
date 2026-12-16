/**
 * What this Studio project can actually run.
 * Only Node and Python commands that stay inside the project are offered.
 */
import { assessCommand } from "@/lib/action-platform/coding-agent/foundation";

export type StudioCommand = { id: string; label: string; command: string };

export type StudioExecutionProfile = {
  languages: Array<"node" | "python">;
  projectKind: "node" | "python" | "action" | "mixed" | "empty";
  packageJson: boolean;
  dependenciesInstalled: boolean | null;
  scripts: { test?: string; build?: string; start?: string };
  commands: StudioCommand[];
  unsupported: string[];
  summary: string;
};

const RUNNABLE = new Set(["js", "mjs", "cjs", "py"]);

function extension(filePath: string): string {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function detectStudioExecution(files: Array<{ path: string; contents?: string }>): StudioExecutionProfile {
  const paths = files.map((file) => file.path);
  const packageFile = files.find((file) => file.path === "package.json");
  let scripts: StudioExecutionProfile["scripts"] = {};
  if (packageFile?.contents) {
    try {
      const parsed = JSON.parse(packageFile.contents) as { scripts?: Record<string, unknown> };
      for (const name of ["test", "build", "start"] as const) {
        const body = parsed.scripts?.[name];
        if (typeof body === "string" && body.trim()) scripts = { ...scripts, [name]: body.trim() };
      }
    } catch {
      scripts = {};
    }
  }
  const extensions = [...new Set(paths.map(extension).filter(Boolean))];
  const unsupported = extensions.filter((ext) => !RUNNABLE.has(ext) && !["json", "md", "txt", "csv"].includes(ext));
  const languages: Array<"node" | "python"> = [];
  if (packageFile || extensions.some((ext) => ext === "js" || ext === "mjs" || ext === "cjs")) languages.push("node");
  if (extensions.includes("py")) languages.push("python");
  const hasAction = paths.includes("action.json");
  const projectKind: StudioExecutionProfile["projectKind"] = languages.length > 1
    ? "mixed"
    : languages[0] === "node"
      ? "node"
      : languages[0] === "python"
        ? "python"
        : hasAction
          ? "action"
          : "empty";
  const commands: StudioCommand[] = [];
  for (const name of ["test", "build", "start"] as const) {
    const body = scripts[name];
    if (!body) continue;
    const decision = assessCommand(body);
    if (decision.decision === "block") {
      unsupported.push(`${name} 스크립트는 실행하지 않습니다.`);
      continue;
    }
    commands.push({ id: name, label: name, command: `npm run ${name}` });
  }
  const firstJs = paths.find((file) => /\.(js|mjs|cjs)$/.test(file));
  const firstPy = paths.find((file) => file.endsWith(".py"));
  if (firstJs) commands.push({ id: "node-file", label: "node", command: `node ${firstJs}` });
  if (firstPy) commands.push({ id: "python-file", label: "python", command: `python ${firstPy}` });
  const dependenciesInstalled = packageFile ? paths.some((file) => file.startsWith("node_modules/")) : null;
  const summary = [
    languages.length ? languages.join(", ") : "실행 언어 없음",
    packageFile ? "package.json 있음" : "package.json 없음",
    commands.length ? commands.map((item) => item.command).join(" · ") : "실행 명령 없음",
  ].join(" · ");
  return {
    languages,
    projectKind,
    packageJson: Boolean(packageFile),
    dependenciesInstalled,
    scripts,
    commands,
    unsupported,
    summary,
  };
}
