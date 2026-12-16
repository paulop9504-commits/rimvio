import { guidelineIssues } from "@/lib/action-platform/guideline";
import { executeAction } from "@/lib/action-platform/runtime";
import { newId } from "@/lib/action-platform/store";
import {
  deleteProjectFile,
  listProjectFiles,
  writeProjectFile,
  inspectProject,
} from "@/lib/action-platform/studio";
import {
  assertInsideProjectDelete,
  assertInsideProjectWrite,
  getTrackedProcess,
  projectFileTree,
  assessCommand,
  runFoundationCommand,
  runProjectGit,
} from "@/lib/action-platform/coding-agent/foundation";
import { validateActionManifest } from "@/lib/action-platform/validate";
import type { ActionManifest, ReleasePackage } from "@/lib/action-platform/types";
import { writeJson, ensureDir, platformRoot, safeSegment } from "@/lib/action-platform/store";
import path from "node:path";
import { buildAgentContext, buildProjectIndex } from "@/lib/action-platform/coding-agent/context-builder";
import type {
  AgentTask,
  AgentToolName,
  ToolCallRecord,
  ToolDefinition,
  ToolExecutionResult,
  ToolResult,
} from "@/lib/action-platform/coding-agent/types";
import { appendEvent, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import {
  multiFilePlanHandoff,
  planMultiFileDevelopment,
  reviewRequestedPackage,
} from "@/lib/action-platform/coding-agent/multi-file";
import {
  buildToolCallingSpec,
  summarizeToolInput,
  validateToolInput,
} from "@/lib/action-platform/coding-agent/tool-spec";

const ALLOWED_TERMINAL = new Set(["build", "test", "verify", "typecheck", "lint", "package"]);
const ALIAS_SCRIPT: Record<string, string> = {
  build: "build",
  test: "test",
  verify: "test",
  typecheck: "typecheck",
  lint: "lint",
  package: "package",
};

async function projectScript(projectId: string, script: string): Promise<{ body: string } | { blocked: string } | null> {
  const files = await listProjectFiles(projectId);
  const file = files.find((item) => item.path === "package.json");
  if (!file) return null;
  try {
    const parsed = JSON.parse(file.contents) as { scripts?: Record<string, unknown> };
    const body = parsed.scripts?.[script];
    if (typeof body !== "string" || !body.trim()) return null;
    const decision = assessCommand(body);
    if (decision.decision === "block") return { blocked: decision.reason };
    return { body };
  } catch {
    return null;
  }
}

function notShipped(name: string): ToolResult {
  return {
    ok: false,
    output: { shipped: false, tool: name },
    message: `${name} is not shipped yet — do not treat as success.`,
  };
}

async function readManifestFromProject(projectId: string): Promise<{
  manifest: ActionManifest | null;
  errors: string[];
  handler: string;
  files: Array<{ path: string; contents: string }>;
}> {
  const files = await listProjectFiles(projectId);
  const actionFile = files.find((file) => file.path === "action.json");
  const handler = files.find((file) => file.path === "handler.ts")?.contents ?? "";
  if (!actionFile) return { manifest: null, errors: ["action.json이 없습니다."], handler, files };
  try {
    const parsed = validateActionManifest(JSON.parse(actionFile.contents) as unknown);
    return parsed.ok
      ? { manifest: parsed.manifest, errors: [], handler, files }
      : { manifest: null, errors: parsed.errors, handler, files };
  } catch {
    return { manifest: null, errors: ["action.json 파싱 실패"], handler, files };
  }
}

function trackFileWrite(task: AgentTask, rel: string, existed: boolean): void {
  if (!existed && !task.createdFiles.includes(rel)) task.createdFiles.push(rel);
  if (!task.modifiedFiles.includes(rel)) task.modifiedFiles.push(rel);
}

export function createToolRegistry(): Map<AgentToolName, ToolDefinition> {
  const tools: ToolDefinition[] = [
    {
      name: "project.inspect",
      description: "Summarize project tree and patterns",
      shipped: true,
      async execute(task) {
        const index = await buildProjectIndex(task.projectId);
        return {
          ok: true,
          output: index as unknown as Record<string, unknown>,
          message: `Inspected ${index.files.length} files`,
        };
      },
    },
    {
      name: "project.search",
      description: "Search file paths and contents",
      shipped: true,
      async execute(task, input) {
        const query = String(input.query ?? "").trim().toLowerCase();
        if (!query) return { ok: false, output: {}, message: "query required" };
        const files = await listProjectFiles(task.projectId);
        const hits = files
          .filter((file) => file.path.toLowerCase().includes(query) || file.contents.toLowerCase().includes(query))
          .slice(0, 40)
          .map((file) => ({ path: file.path, snippet: file.contents.slice(0, 120) }));
        return { ok: true, output: { hits }, message: `${hits.length} hits` };
      },
    },
    {
      name: "project.read_file",
      description: "Read one project file",
      shipped: true,
      async execute(task, input) {
        const rel = String(input.path ?? "");
        const files = await listProjectFiles(task.projectId);
        const file = files.find((item) => item.path === rel);
        if (!file) return { ok: false, output: {}, message: `missing ${rel}` };
        await appendEvent(task.id, { type: "file_read", message: rel, data: { path: rel } });
        return { ok: true, output: { path: rel, contents: file.contents }, message: `read ${rel}` };
      },
    },
    {
      name: "project.read_context",
      description: "Build dynamic agent context",
      shipped: true,
      async execute(task) {
        const context = await buildAgentContext(task);
        return {
          ok: true,
          output: {
            summary: context.summary,
            index: context.index,
            relatedPaths: context.relatedFiles.map((file) => file.path),
          },
          message: context.summary,
        };
      },
    },
    {
      name: "project.list_files",
      description: "List project file paths",
      shipped: true,
      async execute(task) {
        const files = await listProjectFiles(task.projectId);
        const paths = files.map((file) => file.path);
        return { ok: true, output: { paths }, message: `${paths.length} files` };
      },
    },
    {
      name: "project.get_file_tree",
      description: "Project file tree",
      shipped: true,
      async execute(task) {
        const files = await listProjectFiles(task.projectId);
        const tree = projectFileTree(files.map((file) => file.path));
        return { ok: true, output: { tree }, message: `${files.length} files` };
      },
    },
    {
      name: "project.get_project_info",
      description: "Project summary",
      shipped: true,
      async execute(task) {
        const index = await buildProjectIndex(task.projectId);
        return { ok: true, output: index as unknown as Record<string, unknown>, message: `${index.files.length} files` };
      },
    },
    {
      name: "project.search_code",
      description: "Search file paths and contents",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("project.search")!.execute(task, input);
      },
    },
    {
      name: "project.write_file",
      description: "Write a file inside the project workspace",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("file.create")!.execute(task, input);
      },
    },
    {
      name: "project.create_file",
      description: "Create a file inside the project workspace",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("file.create")!.execute(task, input);
      },
    },
    {
      name: "project.apply_patch",
      description: "Replace an exact string in a project file",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("file.patch")!.execute(task, input);
      },
    },
    {
      name: "project.rename_file",
      description: "Rename a file inside the project workspace",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("file.rename")!.execute(task, { from: input.from ?? input.path, to: input.to });
      },
    },
    {
      name: "file.create",
      description: "Create or overwrite a file in the project sandbox",
      shipped: true,
      async execute(task, input) {
        const rel = String(input.path ?? "");
        const contents = String(input.contents ?? "");
        if (!rel) return { ok: false, output: {}, message: "path required" };
        const before = await listProjectFiles(task.projectId);
        const existed = before.some((file) => file.path === rel);
        try {
          await assertInsideProjectWrite(task.projectId, rel, contents);
        } catch (error) {
          const message = error instanceof Error ? error.message : "쓸 수 없습니다.";
          return { ok: false, output: { path: rel }, message };
        }
        trackFileWrite(task, rel, existed);
        await appendEvent(task.id, {
          type: "file_written",
          message: existed ? `updated ${rel}` : `created ${rel}`,
          data: { path: rel, created: !existed },
        });
        return { ok: true, output: { path: rel, created: !existed }, message: `wrote ${rel}` };
      },
    },
    {
      name: "file.patch",
      description: "Replace exact substring in a file",
      shipped: true,
      async execute(task, input) {
        const rel = String(input.path ?? "");
        const find = String(input.find ?? "");
        const replace = String(input.replace ?? "");
        const files = await listProjectFiles(task.projectId);
        const file = files.find((item) => item.path === rel);
        if (!file) return { ok: false, output: {}, message: `missing ${rel}` };
        if (!find || !file.contents.includes(find)) {
          return { ok: false, output: { path: rel }, message: "find string not present" };
        }
        const next = file.contents.replace(find, () => replace);
        await writeProjectFile(task.projectId, rel, next);
        trackFileWrite(task, rel, true);
        await appendEvent(task.id, { type: "file_written", message: `patched ${rel}`, data: { path: rel } });
        return { ok: true, output: { path: rel }, message: `patched ${rel}` };
      },
    },
    {
      name: "file.rename",
      description: "Rename file inside sandbox",
      shipped: true,
      async execute(task, input) {
        const from = String(input.from ?? "");
        const to = String(input.to ?? "");
        const files = await listProjectFiles(task.projectId);
        const file = files.find((item) => item.path === from);
        if (!file) return { ok: false, output: {}, message: `missing ${from}` };
        try {
          await assertInsideProjectWrite(task.projectId, to, file.contents);
          await assertInsideProjectDelete(task.projectId, from);
        } catch (error) {
          const message = error instanceof Error ? error.message : "이름을 바꿀 수 없습니다.";
          return { ok: false, output: { from, to }, message };
        }
        trackFileWrite(task, to, false);
        trackFileWrite(task, from, true);
        return { ok: true, output: { from, to }, message: `renamed ${from} → ${to}` };
      },
    },
    {
      name: "file.delete",
      description: "Delete requires approval",
      shipped: true,
      async execute(task, input) {
        const approved = input.approved === true;
        if (!approved) {
          const approval = {
            id: newId("apr"),
            kind: "delete_file" as const,
            message: `Delete ${String(input.path ?? "")}?`,
            status: "pending" as const,
            createdAt: new Date().toISOString(),
          };
          task.approvalRequests.push(approval);
          task.status = "waiting_approval";
          await saveTask(task);
          await appendEvent(task.id, {
            type: "approval_required",
            message: approval.message,
            data: { approvalId: approval.id },
          });
          return { ok: false, output: { approvalId: approval.id }, message: "approval required" };
        }
        try {
          await deleteProjectFile(task.projectId, String(input.path ?? ""));
        } catch (error) {
          const message = error instanceof Error ? error.message : "삭제할 수 없습니다.";
          return { ok: false, output: {}, message };
        }
        return { ok: true, output: { path: String(input.path ?? "") }, message: `deleted ${String(input.path ?? "")}` };
      },
    },
    {
      name: "code.apply_diff",
      description: "Apply unified-ish find/replace batch",
      shipped: true,
      async execute(task, input) {
        const patches = Array.isArray(input.patches) ? (input.patches as Array<{ path: string; find: string; replace: string }>) : [];
        const applied: string[] = [];
        for (const patch of patches) {
          const result = await createToolRegistry().get("file.patch")!.execute(task, patch);
          if (result.ok) applied.push(patch.path);
        }
        return { ok: applied.length > 0, output: { applied }, message: `applied ${applied.length}` };
      },
    },
    {
      name: "code.inspect_diff",
      description: "List modified files vs checkpoint or empty baseline",
      shipped: true,
      async execute(task) {
        const files = await listProjectFiles(task.projectId);
        const changed = files.filter((file) => task.modifiedFiles.includes(file.path) || task.createdFiles.includes(file.path));
        return {
          ok: true,
          output: {
            modifiedFiles: task.modifiedFiles,
            createdFiles: task.createdFiles,
            previews: changed.map((file) => ({ path: file.path, preview: file.contents.slice(0, 200) })),
          },
          message: `${changed.length} changed files`,
        };
      },
    },
    {
      name: "code.plan_multi_file",
      description: "Plan one change across several project files. Read-only: nothing is written.",
      shipped: true,
      async execute(task, input) {
        const request = typeof input.request === "string" && input.request.trim() ? input.request : task.userRequest;
        const files = await listProjectFiles(task.projectId);
        multiFilePlanHandoff.delete(task.id);
        const planned = planMultiFileDevelopment(request, files);
        if (!planned) {
          return { ok: false, output: { planned: false }, message: "여러 파일에 걸친 변경 요청으로 읽히지 않았습니다." };
        }
        if (!planned.ok) {
          return {
            ok: false,
            output: { planned: false, dependency: reviewRequestedPackage(request, files) },
            message: planned.message,
          };
        }
        const plan = planned.plan;
        multiFilePlanHandoff.set(task.id, plan);
        return {
          ok: true,
          output: {
            planned: true,
            summary: plan.summary,
            requirements: plan.requirements,
            analysis: plan.analysis,
            related: plan.related,
            targets: plan.targets,
            created: plan.groups.filter((group) => group.created).map((group) => group.path),
            modified: plan.groups.filter((group) => !group.created).map((group) => group.path),
            command: plan.command,
            dependency: plan.dependency,
          },
          message: plan.summary,
        };
      },
    },
    {
      name: "terminal.run",
      description: "Run allowlisted sandbox command aliases",
      shipped: true,
      async execute(task, input) {
        const command = String(input.command ?? "").trim();
        const alias = command.toLowerCase();
        if (ALLOWED_TERMINAL.has(alias)) {
          const scriptName = ALIAS_SCRIPT[alias];
          const script = scriptName ? await projectScript(task.projectId, scriptName) : null;
          if (script && "blocked" in script) {
            return { ok: false, output: { command: alias }, message: script.blocked };
          }
          if (script && "body" in script) {
            const ran = await runFoundationCommand({
              projectId: task.projectId,
              taskId: task.id,
              command: `npm run ${scriptName}`,
              approved: false,
            });
            task.terminalLog = [ran.output.stdout, ran.output.stderr].filter(Boolean).join("\n") || task.terminalLog;
            return ran;
          }
          if (alias === "test" || alias === "verify") {
            return createToolRegistry().get("test.run")!.execute(task, {});
          }
          const loaded = await readManifestFromProject(task.projectId);
          if (!loaded.manifest) {
            return { ok: false, output: { errors: loaded.errors }, message: loaded.errors.join("; ") };
          }
          return {
            ok: true,
            output: { command: alias, status: "ok", note: "action.json만 확인했습니다. package.json 스크립트는 없습니다." },
            message: `${alias} ok (manifest present)`,
          };
        }
        const ran = await runFoundationCommand({
          projectId: task.projectId,
          taskId: task.id,
          command,
          approved: input.approved === true,
        });
        if (ran.output.decision === "approve") {
          task.approvalRequests.push({
            id: newId("apr"),
            kind: "terminal",
            message: ran.message,
            status: "pending",
            createdAt: new Date().toISOString(),
          });
          task.status = "waiting_approval";
        }
        task.terminalLog = [ran.output.stdout, ran.output.stderr].filter(Boolean).join("\n") || task.terminalLog;
        return ran;
      },
    },
    {
      name: "terminal.get_output",
      description: "Read captured output of a terminal process",
      shipped: true,
      async execute(_task, input) {
        const proc = getTrackedProcess(String(input.processId ?? ""));
        if (!proc) return { ok: false, output: {}, message: "프로세스가 없습니다." };
        return {
          ok: true,
          output: { processId: proc.id, status: proc.status, stdout: proc.stdout, stderr: proc.stderr, exitCode: proc.exitCode },
          message: proc.status,
        };
      },
    },
    {
      name: "terminal.get_process_status",
      description: "Read whether a terminal process is running",
      shipped: true,
      async execute(_task, input) {
        const proc = getTrackedProcess(String(input.processId ?? ""));
        if (!proc) return { ok: false, output: {}, message: "프로세스가 없습니다." };
        return { ok: true, output: { processId: proc.id, status: proc.status, exitCode: proc.exitCode }, message: proc.status };
      },
    },
    {
      name: "build.run",
      description: "Validate Action package structure",
      shipped: true,
      async execute(task) {
        return createToolRegistry().get("terminal.run")!.execute(task, { command: "build" });
      },
    },
    {
      name: "typecheck.run",
      description: "Validate action.json schema (TS host check not shipped for sandbox packages)",
      shipped: true,
      async execute(task) {
        const loaded = await readManifestFromProject(task.projectId);
        if (!loaded.manifest) {
          return { ok: false, output: { errors: loaded.errors }, message: loaded.errors.join("; ") };
        }
        return {
          ok: true,
          output: { shipped: true, scope: "action-manifest-schema", note: "full tsc on generated tree not shipped" },
          message: "manifest schema ok",
        };
      },
    },
    {
      name: "lint.run",
      description: "Guideline lint for Action packages",
      shipped: true,
      async execute(task) {
        return createToolRegistry().get("guideline.check")!.execute(task, {});
      },
    },
    {
      name: "test.run",
      description: "Guideline + fixture Action Runtime test",
      shipped: true,
      async execute(task) {
        const result = await inspectProject(task.projectId);
        task.testResults = {
          guidelinePassed: result.guideline.passed,
          issues: result.guideline.issues,
          verified: result.execution?.verified ?? false,
          executionId: result.execution?.id ?? null,
          checks: result.execution?.checks ?? [],
          logs: result.execution?.logs ?? [],
        };
        task.guideline = result.guideline;
        if (result.execution) task.executionId = result.execution.id;
        const ok = result.guideline.passed && result.execution?.verified === true;
        return {
          ok,
          output: task.testResults,
          message: ok ? "tests verified" : `tests failed: ${result.guideline.issues.join("; ") || "verification"}`,
        };
      },
    },
    {
      name: "test.get_results",
      description: "Return the last test result recorded on the task",
      shipped: true,
      async execute(task) {
        return {
          ok: task.testResults !== null,
          output: { testResults: task.testResults },
          message: task.testResults ? "test results" : "테스트 결과가 없습니다.",
        };
      },
    },
    {
      name: "guideline.check",
      description: "Rimvio Action Guideline",
      shipped: true,
      async execute(task) {
        const loaded = await readManifestFromProject(task.projectId);
        if (!loaded.manifest) {
          task.guideline = { passed: false, issues: loaded.errors };
          return { ok: false, output: { issues: loaded.errors }, message: loaded.errors.join("; ") };
        }
        const issues = guidelineIssues(loaded.manifest, loaded.handler);
        task.guideline = { passed: issues.length === 0, issues };
        return {
          ok: issues.length === 0,
          output: { issues },
          message: issues.length === 0 ? "guideline pass" : issues.join("; "),
        };
      },
    },
    {
      name: "action.verify",
      description: "Execute Action in fixture Runtime and record verification",
      shipped: true,
      async execute(task) {
        const loaded = await readManifestFromProject(task.projectId);
        if (!loaded.manifest) {
          return { ok: false, output: { errors: loaded.errors }, message: loaded.errors.join("; ") };
        }
        const execution = await executeAction(loaded.manifest, loaded.manifest.metadata.testInput, {
          actorId: "coding-agent",
          recordUsage: false,
        });
        task.executionId = execution.id;
        task.verificationResults = {
          verified: execution.verified,
          status: execution.status,
          checks: execution.checks,
          dataMode: execution.dataMode,
          output: execution.output,
        };
        return {
          ok: execution.verified,
          output: task.verificationResults,
          message: execution.verified ? "verification passed" : "verification failed",
        };
      },
    },
    {
      name: "sandbox.start",
      description: "Mark sandbox session for project (fixture Runtime)",
      shipped: true,
      async execute(task) {
        return {
          ok: true,
          output: { sandbox: "fixture-runtime", projectId: task.projectId },
          message: "fixture sandbox ready",
        };
      },
    },
    {
      name: "sandbox.stop",
      description: "Clear sandbox session marker",
      shipped: true,
      async execute() {
        return { ok: true, output: {}, message: "sandbox stopped" };
      },
    },
    {
      name: "sandbox.inspect",
      description: "Inspect last verification",
      shipped: true,
      async execute(task) {
        return {
          ok: true,
          output: {
            executionId: task.executionId,
            verification: task.verificationResults,
            tests: task.testResults,
          },
          message: task.executionId ? `execution ${task.executionId}` : "no execution yet",
        };
      },
    },
    {
      name: "release.prepare",
      description: "Create Release Package only when verified",
      shipped: true,
      async execute(task) {
        const loaded = await readManifestFromProject(task.projectId);
        if (!loaded.manifest) return { ok: false, output: {}, message: loaded.errors.join("; ") };
        if (!task.verificationResults || task.verificationResults.verified !== true) {
          return { ok: false, output: {}, message: "cannot release without verification" };
        }
        const release: ReleasePackage = {
          id: newId("rel"),
          projectId: task.projectId,
          actionId: loaded.manifest.id,
          version: loaded.manifest.version,
          createdAt: new Date().toISOString(),
          verified: true,
          files: loaded.files.map((file) => file.path),
          guideline: task.guideline?.passed ? "pass" : "fail",
          executionId: task.executionId,
          readyToPublish: true,
        };
        const releaseDir = path.join(platformRoot(), "projects", safeSegment(task.projectId), "releases");
        await ensureDir(releaseDir);
        await writeJson(path.join(releaseDir, `${release.id}.json`), release);
        task.releaseId = release.id;
        return { ok: true, output: { releaseId: release.id }, message: `release ${release.id}` };
      },
    },
    {
      name: "browser.launch",
      description: "Launch isolated Playwright browser",
      shipped: true,
      async execute(task) {
        const { browserLaunch } = await import("@/lib/action-platform/browser/runtime");
        const session = await browserLaunch(task.projectId, { headless: true });
        task.browserSessionId = session.id;
        return { ok: true, output: { sessionId: session.id }, message: `browser ${session.id}` };
      },
    },
    {
      name: "browser.open",
      description: "Navigate browser to URL",
      shipped: true,
      async execute(task, input) {
        const { browserOpen } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "launch browser first" };
        const result = await browserOpen(sessionId, String(input.url ?? ""));
        return { ok: true, output: result as unknown as Record<string, unknown>, message: result.url };
      },
    },
    {
      name: "browser.navigate",
      description: "Navigate to URL",
      shipped: true,
      async execute(task, input) {
        return createToolRegistry().get("browser.open")!.execute(task, input);
      },
    },
    {
      name: "browser.inspect",
      description: "Inspect page state",
      shipped: true,
      async execute(task, input) {
        const { browserInspect } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "no session" };
        const result = await browserInspect(sessionId);
        return { ok: true, output: result as unknown as Record<string, unknown>, message: result.title };
      },
    },
    {
      name: "browser.get_dom",
      description: "Get page DOM HTML",
      shipped: true,
      async execute(task, input) {
        const { browserGetDom } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "no session" };
        const result = await browserGetDom(sessionId, input.selector ? String(input.selector) : undefined);
        return { ok: true, output: result, message: `dom ${result.html.length} chars` };
      },
    },
    {
      name: "browser.get_screenshot",
      description: "Capture screenshot",
      shipped: true,
      async execute(task, input) {
        const { browserGetScreenshot } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "no session" };
        const result = await browserGetScreenshot(sessionId);
        return { ok: true, output: result, message: result.path };
      },
    },
    {
      name: "browser.get_console_errors",
      description: "Collect console errors",
      shipped: true,
      async execute(task, input) {
        const { browserGetConsoleErrors } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "no session" };
        const result = await browserGetConsoleErrors(sessionId);
        return { ok: result.errors.length === 0, output: result, message: `${result.errors.length} console errors` };
      },
    },
    {
      name: "browser.get_network_errors",
      description: "Collect network failures",
      shipped: true,
      async execute(task, input) {
        const { browserGetNetworkErrors } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (!sessionId) return { ok: false, output: {}, message: "no session" };
        const result = await browserGetNetworkErrors(sessionId);
        return { ok: result.errors.length === 0, output: result, message: `${result.errors.length} network errors` };
      },
    },
    {
      name: "browser.click",
      description: "Click selector",
      shipped: true,
      async execute(task, input) {
        const { browserClick } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        await browserClick(sessionId, String(input.selector ?? ""));
        return { ok: true, output: {}, message: `clicked ${String(input.selector ?? "")}` };
      },
    },
    {
      name: "browser.type",
      description: "Type into selector",
      shipped: true,
      async execute(task, input) {
        const { browserType } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        await browserType(sessionId, String(input.selector ?? ""), String(input.text ?? ""));
        return { ok: true, output: {}, message: "typed" };
      },
    },
    {
      name: "browser.fill",
      description: "Fill input",
      shipped: true,
      async execute(task, input) {
        const { browserFill } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        await browserFill(sessionId, String(input.selector ?? ""), String(input.value ?? ""));
        return { ok: true, output: {}, message: "filled" };
      },
    },
    {
      name: "browser.submit",
      description: "Submit form",
      shipped: true,
      async execute(task, input) {
        const { browserSubmit } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        await browserSubmit(sessionId, String(input.selector ?? "form"));
        return { ok: true, output: {}, message: "submitted" };
      },
    },
    {
      name: "browser.reload",
      description: "Reload page",
      shipped: true,
      async execute(task, input) {
        const { browserReload } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        const result = await browserReload(sessionId);
        return { ok: true, output: result, message: result.url };
      },
    },
    {
      name: "browser.set_viewport",
      description: "Set viewport size",
      shipped: true,
      async execute(task, input) {
        const { browserSetViewport } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        await browserSetViewport(sessionId, Number(input.width ?? 1280), Number(input.height ?? 720));
        return { ok: true, output: {}, message: "viewport set" };
      },
    },
    {
      name: "browser.close",
      description: "Close browser session",
      shipped: true,
      async execute(task, input) {
        const { browserClose } = await import("@/lib/action-platform/browser/runtime");
        const sessionId = String(input.sessionId ?? task.browserSessionId ?? "");
        if (sessionId) await browserClose(sessionId);
        task.browserSessionId = null;
        return { ok: true, output: {}, message: "browser closed" };
      },
    },
    {
      name: "git.status",
      description: "Git status inside this workspace only",
      shipped: true,
      async execute(task) {
        return runProjectGit(task.projectId, ["status", "--short"]);
      },
    },
    {
      name: "git.diff",
      description: "Git diff inside this workspace only",
      shipped: true,
      async execute(task) {
        return runProjectGit(task.projectId, ["diff"]);
      },
    },
    {
      name: "git.log",
      description: "Git log inside this workspace only",
      shipped: true,
      async execute(task) {
        return runProjectGit(task.projectId, ["log", "-5", "--oneline"]);
      },
    },
    {
      name: "git.rollback",
      description: "Git rollback",
      shipped: false,
      async execute() {
        return notShipped("git.rollback");
      },
    },
    {
      name: "task.update_plan",
      description: "Update execution plan steps",
      shipped: true,
      async execute(task, input) {
        const steps = Array.isArray(input.steps) ? input.steps : [];
        task.executionPlan = steps.map((step, index) => {
          const item = step as { id?: string; title?: string; status?: string; detail?: string };
          return {
            id: item.id ?? `step_${index + 1}`,
            title: item.title ?? `Step ${index + 1}`,
            status: (item.status as "pending") ?? "pending",
            detail: item.detail,
          };
        });
        await appendEvent(task.id, {
          type: "plan_updated",
          message: `plan → ${task.executionPlan.length} steps`,
          data: { steps: task.executionPlan },
        });
        return { ok: true, output: { steps: task.executionPlan }, message: "plan updated" };
      },
    },
    {
      name: "task.ask_user",
      description: "Pause for user input",
      shipped: true,
      async execute(task, input) {
        task.status = "waiting_approval";
        const approval = {
          id: newId("apr"),
          kind: "destructive" as const,
          message: String(input.question ?? "Need user input"),
          status: "pending" as const,
          createdAt: new Date().toISOString(),
        };
        task.approvalRequests.push(approval);
        await saveTask(task);
        await appendEvent(task.id, {
          type: "approval_required",
          message: approval.message,
          data: { approvalId: approval.id },
        });
        return { ok: true, output: { approvalId: approval.id }, message: "waiting for user" };
      },
    },
  ];

  return new Map(tools.map((tool) => [tool.name, tool]));
}

function pushExecution(task: AgentTask, execution: ToolExecutionResult): void {
  task.toolExecutions = task.toolExecutions ?? [];
  task.toolExecutions.push(execution);
  if (task.toolExecutions.length > 120) task.toolExecutions.splice(0, task.toolExecutions.length - 120);
}

export async function executeTool(
  task: AgentTask,
  name: AgentToolName | string,
  input: Record<string, unknown> = {},
  options: { humanApproved?: boolean } = {},
): Promise<ToolResult> {
  const registry = createToolRegistry();
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const executionId = newId("tex");
  const inputSummary = summarizeToolInput(input);
  const tool = registry.get(name as AgentToolName);

  const finish = async (
    status: ToolExecutionResult["status"],
    result: ToolResult,
    evidenceRefs: string[] = [],
  ): Promise<ToolResult> => {
    const completedAt = new Date().toISOString();
    const durationMs = Date.now() - startedMs;
    const processOk = result.ok;
    const goalOk =
      status === "succeeded"
        ? result.output.verified === false
          ? false
          : result.ok
        : false;
    const execution: ToolExecutionResult = {
      executionId,
      toolId: String(name),
      status,
      inputSummary,
      output: result.output,
      error: status === "succeeded" ? null : result.message,
      evidenceRefs,
      startedAt,
      completedAt,
      durationMs,
      observed: true,
      processOk,
      goalOk,
    };
    pushExecution(task, execution);
    if (tool && status !== "rejected_unregistered") {
      const record: ToolCallRecord = {
        id: executionId,
        name: tool.name,
        input,
        output: result.output,
        ok: status === "succeeded",
        at: completedAt,
        durationMs,
        executionId,
        toolId: tool.name,
        status,
        inputSummary,
        error: execution.error,
        evidenceRefs,
        startedAt,
        completedAt,
      };
      task.toolCalls.push(record);
    }
    await appendEvent(task.id, {
      type: "tool_finished",
      stage: task.stage,
      message: `${name}: ${result.message}`,
      data: {
        ok: status === "succeeded",
        status,
        executionId,
        output: result.output,
        durationMs,
        evidenceRefs,
        processOk,
        goalOk,
      },
    });
    await saveTask(task);
    return result;
  };

  if (!tool) {
    await appendEvent(task.id, {
      type: "tool_started",
      stage: task.stage,
      message: String(name),
      data: { input, rejected: "unregistered" },
    });
    return finish("rejected_unregistered", {
      ok: false,
      output: {},
      message: `unregistered tool ${name} — never executed`,
    });
  }

  const spec = buildToolCallingSpec({
    name: tool.name,
    description: tool.description,
    shipped: tool.shipped,
  });
  if (!tool.shipped) {
    await appendEvent(task.id, {
      type: "tool_started",
      stage: task.stage,
      message: tool.name,
      data: { input, rejected: "not_shipped" },
    });
    return finish("rejected_unregistered", {
      ok: false,
      output: { shipped: false, tool: tool.name },
      message: `${tool.name} is not shipped — do not treat as success.`,
    });
  }

  // `approved` is a caller privilege, not a model argument: the harness strips it from model input
  // (stripToolPrivileges) before calling here, so only trusted callers can still set it.
  const { approved: callerApproved, ...schemaInput } = input;
  const approvedByCaller = options.humanApproved === true || callerApproved === true;
  const validated = validateToolInput(spec.inputSchema, schemaInput);
  if (!validated.ok) {
    await appendEvent(task.id, {
      type: "tool_started",
      stage: task.stage,
      message: tool.name,
      data: { input, rejected: "schema", errors: validated.errors },
    });
    return finish("rejected_schema", {
      ok: false,
      output: { errors: validated.errors },
      message: `bad args: ${validated.errors.join("; ")}`,
    });
  }

  await appendEvent(task.id, {
    type: "tool_started",
    stage: task.stage,
    message: tool.name,
    data: { input, executionId, spec: spec.toolId },
  });

  try {
    const result = await tool.execute(task, approvedByCaller ? { ...schemaInput, approved: true } : schemaInput);
    const evidenceRefs: string[] = [];
    if (typeof result.output.evidenceId === "string") evidenceRefs.push(result.output.evidenceId);
    if (typeof result.output.evidence_id === "string") evidenceRefs.push(result.output.evidence_id);
    if (task.executionId) evidenceRefs.push(task.executionId);
    const status: ToolExecutionResult["status"] = result.ok ? "succeeded" : "failed";
    return finish(status, result, evidenceRefs);
  } catch (error) {
    const message = error instanceof Error ? error.message : "tool threw";
    return finish("failed", { ok: false, output: {}, message });
  }
}

export function listToolCatalog(): Array<{ name: AgentToolName; description: string; shipped: boolean }> {
  return [...createToolRegistry().values()].map((tool) => ({
    name: tool.name,
    description: tool.description,
    shipped: tool.shipped,
  }));
}

export function listRegisteredToolSpecs() {
  return listToolCatalog().map((entry) => buildToolCallingSpec(entry));
}
