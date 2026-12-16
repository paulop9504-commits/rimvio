/**
 * Studio coding tools that touch the project workspace.
 * Commands run in the project files directory. They do not inherit secret env vars.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";
import { deleteProjectFile, listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import { platformRoot, safeRelativeFile, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { AgentTask } from "@/lib/action-platform/coding-agent/types";

export type CommandDecision = "allow" | "block" | "approve";

type TrackedProcess = {
  id: string;
  projectId: string;
  taskId: string;
  command: string;
  status: "running" | "exited" | "killed";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  startedAt: string;
  finishedAt: string | null;
  child: ChildProcess | null;
};

export type PublicProcess = {
  id: string;
  command: string;
  status: TrackedProcess["status"];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  startedAt: string;
  finishedAt: string | null;
};

const processes = new Map<string, TrackedProcess>();
const TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 32_000;

const BLOCK =
  /\brm\s+-rf\b|\bdel\s+\/s\b|\bformat\b(?!(?:\.[\w-]+)*\.(?:[cm]?[jt]sx?|json|md|txt)\b)|\bshutdown\b|\bgit\s+push\b|\bgit\s+reset\s+--hard\b|\bos\.system\b|\bsubprocess\b|\bchild_process\b|\.env\b|\bsecret\b|\bcredential\b|powershell\s+-enc|\bdiskpart\b|\breg\s+delete\b/i;

function filesDir(projectId: string): string {
  return path.join(platformRoot(), "projects", safeSegment(projectId), "files");
}

function clip(text: string): string {
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n…` : text;
}

function redact(text: string): string {
  return text.replace(/((?:KEY|TOKEN|SECRET|PASSWORD)\s*[=:]\s*)\S+/gi, "$1[redacted]");
}

function outsideQuotes(command: string): string {
  return command.replace(/"([^"]*)"|'([^']*)'/g, " ");
}

export function assessCommand(command: string): { decision: CommandDecision; reason: string } {
  const text = command.trim();
  if (!text) return { decision: "block", reason: "빈 명령입니다." };
  if (BLOCK.test(text)) return { decision: "block", reason: "위험한 명령은 실행하지 않습니다." };
  const bare = outsideQuotes(text);
  if (/[|&;<>`$]/.test(bare) || /\.\.[\\/]/.test(text) || /(^|\s)\.\.(\s|$)/.test(text) || /[A-Za-z]:[\\/]/.test(text)) {
    return { decision: "block", reason: "작업 공간 밖으로 나가는 명령은 실행하지 않습니다." };
  }
  if (/^(python|py|node|npm|npx)(\s|$)/i.test(text) || /^git\s+(status|diff|log)(\s|$)/i.test(text)) {
    return { decision: "allow", reason: "허용된 실행입니다." };
  }
  return { decision: "approve", reason: "이 명령은 승인이 필요합니다." };
}

function scrubEnv(): NodeJS.ProcessEnv {
  const keep = ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE"];
  const env = { PYTHONIOENCODING: "utf-8" } as unknown as NodeJS.ProcessEnv;
  for (const key of keep) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

/** The WindowsApps python.exe alias installs an interpreter into the working directory. */
export function resolveHostPython(): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter((dir) => dir && !/WindowsApps/i.test(dir));
  const names = process.platform === "win32" ? ["python.exe", "python3.exe"] : ["python3", "python"];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        accessSync(candidate, constants.F_OK);
        return candidate;
      } catch {
        /* try the next directory */
      }
    }
  }
  return null;
}

function resolveNpm(): { node: string; cli: string } | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter((dir) => dir && !/WindowsApps/i.test(dir));
  for (const dir of dirs) {
    const cli = path.join(dir, "node_modules", "npm", "bin", "npm-cli.js");
    const node = path.join(dir, process.platform === "win32" ? "node.exe" : "node");
    try {
      accessSync(cli, constants.F_OK);
      accessSync(node, constants.F_OK);
      return { node, cli };
    } catch {
      /* try the next directory */
    }
  }
  return null;
}

function commandSpawn(bin: string, rest: string[]): { bin: string; args: string[] } | { missing: string } {
  if (/^(python|python3)$/i.test(bin)) {
    const resolved = resolveHostPython();
    if (resolved) return { bin: resolved, args: rest };
    return { bin: "py", args: ["-3", ...rest] };
  }
  if (/^(npm|npx)$/i.test(bin)) {
    const resolved = resolveNpm();
    if (!resolved) return { missing: "이 컴퓨터에서 npm을 찾지 못했습니다." };
    const cli = bin.toLowerCase() === "npx" ? path.join(path.dirname(resolved.cli), "npx-cli.js") : resolved.cli;
    return { bin: resolved.node, args: [cli, ...rest] };
  }
  return { bin, args: rest };
}

function tokenize(command: string): string[] {
  const args: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of command.matchAll(pattern)) {
    args.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return args;
}

export function projectFileTree(paths: string[]): Array<{ name: string; path?: string; children?: unknown[] }> {
  const root: Array<{ name: string; path?: string; children?: Array<{ name: string; path?: string; children?: unknown[] }> }> = [];
  for (const filePath of paths) {
    const parts = filePath.split("/");
    let level = root;
    parts.forEach((part, index) => {
      const isFile = index === parts.length - 1;
      let node = level.find((item) => item.name === part);
      if (!node) {
        node = isFile ? { name: part, path: filePath } : { name: part, children: [] };
        level.push(node);
      }
      if (!isFile) {
        node.children ??= [];
        level = node.children as typeof level;
      }
    });
  }
  return root;
}

export function killTaskProcesses(taskId: string): number {
  let killed = 0;
  for (const proc of processes.values()) {
    if (proc.taskId !== taskId || proc.status !== "running") continue;
    proc.status = "killed";
    proc.child?.kill();
    killed += 1;
  }
  return killed;
}

export function getTrackedProcess(id: string): TrackedProcess | null {
  return processes.get(id) ?? null;
}

export function listProjectProcesses(projectId: string): PublicProcess[] {
  return [...processes.values()]
    .filter((proc) => proc.projectId === projectId)
    .map((proc) => ({
      id: proc.id,
      command: proc.command,
      status: proc.status,
      exitCode: proc.exitCode,
      stdout: proc.stdout,
      stderr: proc.stderr,
      startedAt: proc.startedAt,
      finishedAt: proc.finishedAt,
    }))
    .reverse();
}

export function stopProjectProcess(projectId: string, processId: string): { ok: boolean; message: string } {
  const proc = processes.get(processId);
  if (!proc || proc.projectId !== projectId) return { ok: false, message: "프로세스가 없습니다." };
  if (proc.status !== "running") return { ok: true, message: "이미 끝났습니다." };
  proc.status = "killed";
  proc.child?.kill();
  return { ok: true, message: "중단을 요청했습니다." };
}

export async function runFoundationCommand(input: {
  projectId: string;
  taskId: string;
  command: string;
  approved: boolean;
  /** Return while the process is still running. The caller can stop it. */
  wait?: boolean;
}): Promise<{ ok: boolean; output: Record<string, unknown>; message: string }> {
  const decision = assessCommand(input.command);
  if (decision.decision === "block") {
    return { ok: false, output: { decision: "block", reason: decision.reason }, message: decision.reason };
  }
  if (decision.decision === "approve" && !input.approved) {
    return { ok: false, output: { decision: "approve", reason: decision.reason }, message: decision.reason };
  }
  const args = tokenize(input.command);
  const [rawBin, ...rest] = args;
  if (!rawBin) return { ok: false, output: {}, message: "빈 명령입니다." };
  const spawned = commandSpawn(rawBin, rest);
  if ("missing" in spawned) {
    return { ok: false, output: { command: input.command }, message: spawned.missing };
  }
  const bin = spawned.bin;
  const commandArgs = spawned.args;
  const id = `proc_${Date.now().toString(36)}`;
  const tracked: TrackedProcess = {
    id,
    projectId: input.projectId,
    taskId: input.taskId,
    command: input.command,
    status: "running",
    exitCode: null,
    stdout: "",
    stderr: "",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    child: null,
  };
  processes.set(id, tracked);
  const cwd = filesDir(input.projectId);
  const done = new Promise<void>((resolve) => {
    const finish = (status: TrackedProcess["status"], exitCode: number | null) => {
      tracked.status = status;
      tracked.exitCode = exitCode;
      tracked.finishedAt = new Date().toISOString();
      tracked.child = null;
      tracked.stdout = redact(tracked.stdout);
      tracked.stderr = redact(tracked.stderr);
      resolve();
    };
    let child: ChildProcess;
    try {
      child = spawn(bin, commandArgs, { cwd, env: scrubEnv(), shell: false, windowsHide: true });
    } catch (error) {
      tracked.stderr = error instanceof Error ? error.message : "실행하지 못했습니다.";
      finish("exited", 127);
      return;
    }
    tracked.child = child;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      tracked.status = "killed";
      child.kill();
      finish("killed", null);
    }, TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      tracked.stdout = clip(tracked.stdout + chunk);
    });
    child.stderr?.on("data", (chunk: string) => {
      tracked.stderr = clip(tracked.stderr + chunk);
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      tracked.stderr = clip(`${tracked.stderr}${error.message}`);
      finish("exited", 127);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish(tracked.status === "killed" ? "killed" : "exited", code);
    });
  });
  if (input.wait === false) {
    return {
      ok: true,
      output: { processId: id, status: tracked.status, command: input.command },
      message: "실행을 시작했습니다.",
    };
  }
  await done;
  const ok = tracked.status === "exited" && tracked.exitCode === 0;
  return {
    ok,
    output: {
      processId: id,
      status: tracked.status,
      exitCode: tracked.exitCode,
      stdout: tracked.stdout,
      stderr: tracked.stderr,
      command: input.command,
    },
    message: ok ? input.command : tracked.stderr || `종료 코드 ${String(tracked.exitCode)}`,
  };
}

export async function runProjectGit(
  projectId: string,
  args: string[],
): Promise<{ ok: boolean; output: Record<string, unknown>; message: string }> {
  const cwd = filesDir(projectId);
  const probe = await runFoundationCommand({
    projectId,
    taskId: "git-probe",
    command: "git rev-parse --show-toplevel",
    approved: true,
  });
  if (!probe.ok) {
    return { ok: false, output: probe.output, message: "이 작업 공간에서 Git을 확인하지 못했습니다." };
  }
  const toplevel = path.resolve(String(probe.output.stdout ?? "").trim());
  if (toplevel.toLowerCase() !== path.resolve(cwd).toLowerCase()) {
    return { ok: false, output: { confined: true }, message: "이 작업 공간의 Git 저장소가 아닙니다." };
  }
  return runFoundationCommand({
    projectId,
    taskId: "git",
    command: `git ${args.join(" ")}`,
    approved: true,
  });
}

export async function saveFoundationRecord(task: AgentTask): Promise<string> {
  const record = {
    purpose: task.userRequest,
    changedFiles: [...new Set([...task.createdFiles, ...task.modifiedFiles])],
    commands: task.toolCalls.filter((call) => call.name === "terminal.run").map((call) => call.input.command ?? null),
    testResults: task.testResults,
    tools: task.toolCalls.map((call) => ({ name: call.name, ok: call.ok })),
    approvals: task.approvalRequests,
    repairs: task.repairAttempts,
    terminalLog: task.terminalLog,
    savedAt: new Date().toISOString(),
  };
  const file = path.join(platformRoot(), "projects", safeSegment(task.projectId), "foundation.json");
  await writeJson(file, record);
  return file;
}

/** One bounded repair: a failing sum check whose implementation subtracts. */
export async function repairSumCheck(task: AgentTask, command: string): Promise<{ ok: boolean; message: string }> {
  const first = await runFoundationCommand({
    projectId: task.projectId,
    taskId: task.id,
    command,
    approved: false,
  });
  task.terminalLog = `${String(first.output.stdout ?? "")}\n${String(first.output.stderr ?? "")}`.trim();
  if (first.ok) return { ok: true, message: "이미 통과했습니다." };
  const output = task.terminalLog;
  if (!/expected 3/.test(output)) {
    task.repairAttempts.push({
      at: new Date().toISOString(),
      fingerprint: "unparsed-failure",
      strategy: "stop",
      result: "same",
      detail: "로그에서 고칠 위치를 찾지 못했습니다.",
    });
    return { ok: false, message: "로그에서 고칠 위치를 찾지 못했습니다." };
  }
  const files = await listProjectFiles(task.projectId);
  const target = files.find((file) => file.contents.includes("a - b"));
  if (!target) return { ok: false, message: "뺄셈 구현을 찾지 못했습니다." };
  await writeProjectFile(task.projectId, target.path, target.contents.replace("a - b", "a + b"));
  if (!task.modifiedFiles.includes(target.path)) task.modifiedFiles.push(target.path);
  const second = await runFoundationCommand({
    projectId: task.projectId,
    taskId: task.id,
    command,
    approved: false,
  });
  task.terminalLog = `${String(second.output.stdout ?? "")}\n${String(second.output.stderr ?? "")}`.trim();
  task.repairAttempts.push({
    at: new Date().toISOString(),
    fingerprint: "sum-subtract",
    strategy: "replace-subtract-with-add",
    result: second.ok ? "fixed" : "same",
    detail: target.path,
  });
  task.testResults = { command, verified: second.ok, output: task.terminalLog };
  return { ok: second.ok, message: second.ok ? `${target.path}를 고치고 테스트를 다시 통과했습니다.` : "다시 실행해도 실패했습니다." };
}

export async function assertInsideProjectWrite(projectId: string, rel: string, contents: string): Promise<void> {
  safeRelativeFile(rel);
  await writeProjectFile(projectId, rel, contents);
}

export async function assertInsideProjectDelete(projectId: string, rel: string): Promise<void> {
  safeRelativeFile(rel);
  await deleteProjectFile(projectId, rel);
}
