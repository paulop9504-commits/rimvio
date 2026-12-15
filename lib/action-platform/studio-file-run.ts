/**
 * Run the open file with the runner its extension selects.
 * TypeScript stays editor-only. Hub execution stays on action.json.
 */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runCodeSandbox } from "@/lib/action-platform/code-sandbox";
import { studioFileLanguage, type StudioRunner } from "@/lib/action-platform/studio-file-language";
import { resolveHostPython } from "@/lib/action-platform/coding-agent/foundation";
import { inspectProject } from "@/lib/action-platform/studio";
import { platformRoot, safeRelativeFile, safeSegment } from "@/lib/action-platform/store";

export type StudioFileRun = {
  path: string;
  language: string;
  runner: StudioRunner;
  command: string | null;
  status: "ok" | "editor_only" | "failed" | "missing_runtime" | "timeout";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  message: string;
};

const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 32_000;

function filesDir(projectId: string): string {
  return path.join(platformRoot(), "projects", safeSegment(projectId), "files");
}

function resolveProjectFile(projectId: string, rel: string): { safe: string; absolute: string; root: string } {
  const safe = safeRelativeFile(rel);
  const root = path.resolve(filesDir(projectId));
  const absolute = path.resolve(root, ...safe.split("/"));
  const relative = path.relative(root, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("허용되지 않는 파일 경로입니다.");
  }
  return { safe, absolute, root };
}

function clip(text: string): string {
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n…` : text;
}

function spawnCollect(command: string, args: string[], cwd: string): Promise<StudioFileRun & { missing: boolean }> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({
        path: "",
        language: "",
        runner: "python",
        command: null,
        status: "timeout",
        exitCode: null,
        stdout: clip(stdout),
        stderr: clip(stderr),
        message: "실행 시간이 초과되었습니다.",
        missing: false,
      });
    }, TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const missing = error.code === "ENOENT";
      resolve({
        path: "",
        language: "",
        runner: "python",
        command: null,
        status: missing ? "missing_runtime" : "failed",
        exitCode: null,
        stdout: "",
        stderr: error.message,
        message: missing ? "이 컴퓨터에 Python이 없습니다." : error.message,
        missing,
      });
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const exitCode = code ?? 1;
      resolve({
        path: "",
        language: "",
        runner: "python",
        command: null,
        status: exitCode === 0 ? "ok" : "failed",
        exitCode,
        stdout: clip(stdout),
        stderr: clip(stderr),
        message: exitCode === 0 ? "실행됨" : `종료 코드 ${exitCode}`,
        missing: false,
      });
    });
  });
}

async function runPython(absolute: string, cwd: string, fileName: string): Promise<Pick<StudioFileRun, "command" | "status" | "exitCode" | "stdout" | "stderr" | "message">> {
  const python = resolveHostPython();
  const attempts = [
    ...(python ? [{ command: python, args: [absolute], shown: `python ${fileName}` }] : []),
    { command: "py", args: ["-3", absolute], shown: `py -3 ${fileName}` },
  ];
  let last: Awaited<ReturnType<typeof spawnCollect>> | null = null;
  for (const attempt of attempts) {
    const result = await spawnCollect(attempt.command, attempt.args, cwd);
    if (!result.missing) {
      return {
        command: attempt.shown,
        status: result.status,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        message: result.status === "ok" ? attempt.shown : result.message,
      };
    }
    last = result;
  }
  return {
    command: `python ${fileName}`,
    status: "missing_runtime",
    exitCode: null,
    stdout: "",
    stderr: last?.stderr ?? "",
    message: "이 컴퓨터에 Python이 없습니다.",
  };
}

export async function runStudioFile(projectId: string, rel: string): Promise<StudioFileRun> {
  const { safe, absolute, root } = resolveProjectFile(projectId, rel);
  const info = studioFileLanguage(safe);
  const base = {
    path: safe,
    language: info.language,
    runner: info.runner,
  };

  if (info.runner === "none") {
    return {
      ...base,
      command: null,
      status: "editor_only",
      exitCode: null,
      stdout: "",
      stderr: "",
      message: `${safe}는 편집용입니다. Hub 실행은 action.json입니다.`,
    };
  }

  if (info.runner === "action") {
    const inspection = await inspectProject(projectId);
    const logs = [
      ...(inspection.guideline.issues ?? []),
      ...(inspection.execution?.logs ?? []),
      ...(inspection.execution?.checks.map((check) => `${check.passed ? "✓" : "✗"} ${check.rule} ${check.detail}`) ?? []),
    ];
    const ok = inspection.execution?.verified === true;
    return {
      ...base,
      command: "action.json",
      status: ok ? "ok" : "failed",
      exitCode: ok ? 0 : 1,
      stdout: logs.join("\n"),
      stderr: "",
      message: ok ? "action.json 실행됨" : inspection.guideline.issues[0] ?? "action.json 검사가 통과하지 않았습니다.",
    };
  }

  if (info.runner === "javascript") {
    const code = await readFile(absolute, "utf8");
    const sandbox = runCodeSandbox(code);
    return {
      ...base,
      command: `node ${path.posix.basename(safe)}`,
      status: sandbox.accepted ? "ok" : "failed",
      exitCode: sandbox.accepted ? 0 : 1,
      stdout: [...sandbox.logs, sandbox.result == null ? "" : JSON.stringify(sandbox.result)].filter(Boolean).join("\n"),
      stderr: sandbox.accepted ? "" : sandbox.message,
      message: sandbox.accepted ? `node ${path.posix.basename(safe)}` : sandbox.message,
    };
  }

  try {
    await readFile(absolute);
  } catch {
    return {
      ...base,
      command: `python ${path.posix.basename(safe)}`,
      status: "failed",
      exitCode: null,
      stdout: "",
      stderr: "",
      message: "파일이 없습니다.",
    };
  }

  const python = await runPython(absolute, root, path.posix.basename(safe));
  return { ...base, ...python };
}
