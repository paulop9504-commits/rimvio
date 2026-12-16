import { listProjectFiles } from "@/lib/action-platform/studio";
import { fingerprintError, buildAgentContext } from "@/lib/action-platform/coding-agent/context-builder";
import {
  buildInitialPlan,
  draftGuideManifest,
  handlerSource,
  inferAcceptance,
  inferRequirements,
  planObservationNotes,
  readmeSource,
  studioTreeFiles,
} from "@/lib/action-platform/coding-agent/planning";
import { executeTool } from "@/lib/action-platform/coding-agent/tools";
import {
  appendEvent,
  createEmptyTask,
  loadTask,
  saveCheckpoint,
  saveTask,
} from "@/lib/action-platform/coding-agent/task-store";
import type { AgentMode, AgentTask } from "@/lib/action-platform/coding-agent/types";
import type { FileChange, Phase } from "@/lib/action-platform/types";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm/types";
import { listProviderKeyStatuses } from "@/lib/action-platform/llm/secrets";
import { draftActionFromFoundation } from "@/lib/action-platform/coding-agent/action-draft";
import { arithmeticRepair, planAutonomousCoding } from "@/lib/action-platform/coding-agent/autonomous";
import { killTaskProcesses, saveFoundationRecord } from "@/lib/action-platform/coding-agent/foundation";
import { detectStudioExecution } from "@/lib/action-platform/studio-execution";
import { noteStudioTask, studioAgentBrief } from "@/lib/action-platform/studio-memory";
import { alignHarnessWithTask } from "@/lib/action-platform/coding-agent/harness";
import type { MultiFileEvidence } from "@/lib/action-platform/coding-agent/multi-file";
import { runMultiFileDevelopment } from "@/lib/action-platform/coding-agent/multi-file-run";
import { applyModelSelection, runLlmToolLoop } from "@/lib/action-platform/coding-agent/llm-loop";

function markStep(task: AgentTask, id: string, status: "running" | "done" | "failed" | "skipped", detail?: string): void {
  const step = task.executionPlan.find((item) => item.id === id);
  if (!step) return;
  step.status = status;
  if (detail) step.detail = detail;
  task.currentStepId = id;
  if (status === "done" && !task.completedSteps.includes(id)) task.completedSteps.push(id);
}

async function emit(task: AgentTask, type: Parameters<typeof appendEvent>[1]["type"], message: string, data?: Record<string, unknown>): Promise<void> {
  await appendEvent(task.id, { type, stage: task.stage, message, data });
}

async function readStudioBrief(task: AgentTask): Promise<void> {
  try {
    const brief = await studioAgentBrief(task.projectId);
    if (!brief || task.observations.includes(brief)) return;
    task.observations.push(brief);
  } catch {
    /* 규칙을 읽지 못해도 작업은 계속합니다. */
  }
}

async function rememberStudioTask(task: AgentTask, status: string): Promise<void> {
  try {
    await noteStudioTask(task.projectId, {
      purpose: task.userRequest,
      changedFiles: [...new Set([...task.createdFiles, ...task.modifiedFiles])],
      status,
      error: status === "completed" ? null : task.message,
    });
  } catch {
    /* 기억 저장 실패가 작업을 실패로 만들지 않습니다. */
  }
}

function recordError(task: AgentTask, message: string, file?: string): string {
  const fingerprint = fingerprintError(message, file);
  task.errorHistory.push({
    at: new Date().toISOString(),
    stage: task.stage,
    fingerprint,
    message,
    file,
  });
  if (task.lastErrorFingerprint === fingerprint) task.sameErrorStreak += 1;
  else {
    task.lastErrorFingerprint = fingerprint;
    task.sameErrorStreak = 1;
  }
  return fingerprint;
}

async function shouldStop(task: AgentTask): Promise<boolean> {
  const fresh = await loadTask(task.id);
  if (!fresh) return true;
  if (fresh.status === "cancelled" || fresh.status === "paused" || fresh.status === "waiting_approval") {
    Object.assign(task, fresh);
    return true;
  }
  return false;
}

async function repairManifest(task: AgentTask, issues: string[]): Promise<boolean> {
  task.stage = "repair";
  const fingerprint = recordError(task, issues.join("; "), "action.json");
  if (task.sameErrorStreak > task.maxSameErrorRepairs) {
    task.repairAttempts.push({
      at: new Date().toISOString(),
      fingerprint,
      strategy: "stop-same-error",
      result: "same",
      detail: `동일 오류 ${task.sameErrorStreak}회 — 사용자 개입 필요`,
    });
    await emit(task, "repair_attempt", "동일 오류 한도 초과", { fingerprint, streak: task.sameErrorStreak });
    return false;
  }
  if (task.iteration > task.maxIterations) {
    await emit(task, "log", `iteration cap ${task.maxIterations}`);
    return false;
  }

  const read = await executeTool(task, "project.read_file", { path: "action.json" });
  if (!read.ok) return false;
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(String(read.output.contents ?? "{}")) as Record<string, unknown>;
  } catch {
    return false;
  }

  const strategy: string[] = [];
  const description = String(manifest.description ?? "");
  const metadata = (manifest.metadata ?? {}) as Record<string, unknown>;
  if (issues.some((issue) => /샘플|fixture|dataMode/i.test(issue)) || !metadata.fixtureReason) {
    metadata.fixtureReason = String(metadata.fixtureReason ?? "샘플 데이터 — live API 미승인");
    strategy.push("fixtureReason");
  }
  if (!/샘플|fixture|sample/i.test(description)) {
    manifest.description = `${description} 샘플 데이터입니다.`;
    strategy.push("description-sample");
  }
  manifest.metadata = metadata;

  await executeTool(task, "file.create", {
    path: "action.json",
    contents: `${JSON.stringify(manifest, null, 2)}\n`,
  });
  if (typeof manifest === "object") {
    await executeTool(task, "file.create", {
      path: "handler.ts",
      contents: handlerSource(manifest as never),
    });
  }

  task.repairAttempts.push({
    at: new Date().toISOString(),
    fingerprint,
    strategy: strategy.join(",") || "noop",
    result: "improved",
    detail: issues.join("; "),
  });
  await emit(task, "repair_attempt", `repair: ${strategy.join(",") || "none"}`, { fingerprint });
  await emit(task, "error_analyzed", issues.join("; "), { fingerprint });
  return true;
}

async function runGuideLoop(task: AgentTask): Promise<void> {
  await readStudioBrief(task);
  // OBSERVE
  task.stage = "observe";
  markStep(task, "observe", "running");
  await emit(task, "stage", "OBSERVE");
  const inspect = await executeTool(task, "project.inspect", {});
  const context = await executeTool(task, "project.read_context", {});
  const index = inspect.output as { files?: unknown[]; patterns?: string[]; hasActionJson?: boolean };
  const notes = planObservationNotes({
    projectId: task.projectId,
    files: Array.isArray(index.files) ? (index.files as never) : [],
    hasActionJson: Boolean(index.hasActionJson),
    hasHandler: false,
    hasReadme: false,
    hasPackageJson: false,
    hasTsconfig: false,
    patterns: Array.isArray(index.patterns) ? (index.patterns as string[]) : [],
  });
  task.observations.push(...notes, String(context.output.summary ?? ""));
  await emit(task, "observation", notes.join(" · "));
  markStep(task, "observe", "done", notes.join(" · "));
  if (await shouldStop(task)) return;

  // PLAN
  task.stage = "plan";
  markStep(task, "plan", "running");
  await emit(task, "stage", "PLAN");
  task.requirements = inferRequirements(task.userRequest, task.mode);
  task.acceptanceCriteria = inferAcceptance(task.userRequest, task.mode);
  await executeTool(task, "task.update_plan", {
    steps: buildInitialPlan(task.mode).map((step) => ({
      ...step,
      status: step.id === "observe" ? "done" : step.id === "plan" ? "running" : "pending",
    })),
  });
  markStep(task, "plan", "done", `${task.requirements.length} requirements`);
  if (await shouldStop(task)) return;

  // Checkpoint before ACT
  const beforeFiles = await listProjectFiles(task.projectId);
  const snapshot: Record<string, string> = {};
  for (const file of beforeFiles) snapshot[file.path] = file.contents;
  await saveCheckpoint(task, "before-act", snapshot);

  // ACT — scaffold via tools
  task.stage = "act";
  markStep(task, "scaffold", "running");
  await emit(task, "stage", "ACT");
  const manifest = draftGuideManifest(task.projectId, task.userRequest);
  await executeTool(task, "file.create", {
    path: "action.json",
    contents: `${JSON.stringify(manifest, null, 2)}\n`,
  });
  await executeTool(task, "file.create", {
    path: "handler.ts",
    contents: handlerSource(manifest),
  });
  await executeTool(task, "file.create", {
    path: "README.md",
    contents: readmeSource(manifest, task.userRequest),
  });
  await executeTool(task, "file.create", {
    path: "test.json",
    contents: `${JSON.stringify({ input: manifest.metadata.testInput }, null, 2)}\n`,
  });
  for (const file of studioTreeFiles(manifest, task.userRequest)) {
    await executeTool(task, "file.create", { path: file.path, contents: file.contents });
  }
  markStep(task, "scaffold", "done", "action.json + Studio tree (src/actions/…)");
  if (await shouldStop(task)) return;

  // EXECUTE + OBSERVE RESULT + REPAIR loop
  let verified = false;
  while (task.iteration < task.maxIterations) {
    if (await shouldStop(task)) return;
    task.iteration += 1;

    task.stage = "execute";
    markStep(task, "build", "running");
    await emit(task, "stage", "EXECUTE");
    await executeTool(task, "sandbox.start", {});
    const build = await executeTool(task, "build.run", {});
    const typecheck = await executeTool(task, "typecheck.run", {});
    markStep(task, "build", build.ok && typecheck.ok ? "done" : "failed", build.message);

    task.stage = "observe_result";
    await emit(task, "stage", "OBSERVE RESULT");
    markStep(task, "test", "running");
    const guideline = await executeTool(task, "guideline.check", {});
    const test = await executeTool(task, "test.run", {});

    if (!guideline.ok || !test.ok) {
      task.stage = "analyze";
      await emit(task, "stage", "ANALYZE");
      const issues = [
        ...((guideline.output.issues as string[]) ?? []),
        test.ok ? "" : test.message,
      ].filter(Boolean);
      markStep(task, "test", "failed", issues.join("; "));
      const repaired = await repairManifest(task, issues);
      if (!repaired) {
        task.status = "failed";
        task.message = `자동 복구 한도 도달: ${issues.join("; ")}`;
        await emit(task, "task_failed", task.message);
        await saveTask(task);
        return;
      }
      continue;
    }

    markStep(task, "test", "done", "guideline + runtime test");
    task.stage = "verify";
    markStep(task, "verify", "running");
    await emit(task, "stage", "VERIFY");
    const verify = await executeTool(task, "action.verify", {});
    if (!verify.ok) {
      markStep(task, "verify", "failed", verify.message);
      const repaired = await repairManifest(task, [verify.message]);
      if (!repaired) {
        task.status = "failed";
        task.message = verify.message;
        await emit(task, "task_failed", task.message);
        await saveTask(task);
        return;
      }
      continue;
    }

    markStep(task, "verify", "done", "verified");
    verified = true;
    break;
  }

  if (!verified) {
    task.status = "failed";
    task.message = "검증을 통과하지 못했습니다.";
    await emit(task, "task_failed", task.message);
    await saveTask(task);
    return;
  }

  // COMPLETE — release
  markStep(task, "release", "running");
  const release = await executeTool(task, "release.prepare", {});
  markStep(task, "release", release.ok ? "done" : "failed", release.message);
  await executeTool(task, "sandbox.stop", {});
  await executeTool(task, "code.inspect_diff", {});

  task.stage = "complete";
  markStep(task, "complete", "done");
  task.status = "completed";
  task.message = release.ok
    ? "검증된 Release Package를 만들었습니다. Hub 배포는 별도 승인이 필요합니다. 데이터는 샘플입니다."
    : "검증은 통과했으나 Release Package 생성에 실패했습니다.";
  await emit(task, "task_completed", task.message, {
    releaseId: task.releaseId,
    executionId: task.executionId,
    modifiedFiles: task.modifiedFiles,
    createdFiles: task.createdFiles,
    guideline: task.guideline,
    verification: task.verificationResults,
  });
  await saveTask(task);
}

async function runCommandAndRepair(task: AgentTask, command: string): Promise<{ ok: boolean; message: string }> {
  task.stage = "execute";
  const first = await executeTool(task, "terminal.run", { command });
  if (first.ok) return { ok: true, message: first.message };
  if (first.output.decision === "block" || first.output.decision === "approve") return { ok: false, message: first.message };
  const files = await listProjectFiles(task.projectId);
  const output = `${String(first.output.stdout ?? "")}\n${String(first.output.stderr ?? "")}`;
  const repair = arithmeticRepair(files, output);
  if (!repair) return { ok: false, message: first.message || "실행에 실패했고, 로그에서 고칠 위치를 찾지 못했습니다." };
  task.stage = "repair";
  const patched = await executeTool(task, "project.apply_patch", repair);
  if (!patched.ok) return { ok: false, message: patched.message };
  const second = await executeTool(task, "terminal.run", { command });
  task.repairAttempts.push({
    at: new Date().toISOString(),
    fingerprint: "arithmetic",
    strategy: `${repair.find} → ${repair.replace}`,
    result: second.ok ? "fixed" : "same",
    detail: repair.path,
  });
  await emit(task, "repair_attempt", second.ok ? `${repair.path}를 고치고 다시 통과했습니다.` : "다시 실행해도 실패했습니다.", repair);
  return { ok: second.ok, message: second.ok ? `${repair.path}를 고치고 다시 통과했습니다.` : second.message };
}

async function runAutonomousPlan(task: AgentTask, files: string[]): Promise<void> {
  const projectFiles = await listProjectFiles(task.projectId);
  const plan = planAutonomousCoding(task.userRequest, projectFiles);
  if (!plan) return;
  task.observations.push(detectStudioExecution(projectFiles).summary);
  task.stage = "plan";
  markStep(task, "observe", "done", `파일 ${files.length}개`);
  markStep(task, "plan", "done", plan.map((step) => step.kind).join(" → "));
  const wrote: string[] = [];
  let runMessage = "";
  let ranOk = false;
  for (const step of plan) {
    if (await shouldStop(task)) return;
    if (step.kind === "fail") {
      task.status = "failed";
      task.message = step.message;
      await emit(task, "task_failed", task.message);
      await saveTask(task);
      return;
    }
    if (step.kind === "write") {
      task.stage = "act";
      const written = await executeTool(task, "project.write_file", { path: step.path, contents: step.contents });
      if (!written.ok) {
        task.status = "failed";
        task.message = written.message;
        await emit(task, "task_failed", task.message);
        await saveTask(task);
        return;
      }
      wrote.push(step.path);
      markStep(task, "scaffold", "done", wrote.join(", "));
    }
    if (step.kind === "patch") {
      task.stage = "act";
      const patched = await executeTool(task, "project.apply_patch", { path: step.path, find: step.find, replace: step.replace });
      if (!patched.ok) {
        task.status = "failed";
        task.message = patched.message;
        await emit(task, "task_failed", task.message);
        await saveTask(task);
        return;
      }
      wrote.push(step.path);
    }
    if (step.kind === "run") {
      const ran = await runCommandAndRepair(task, step.command);
      runMessage = ran.message;
      if (ran.ok) ranOk = true;
      markStep(task, "test", ran.ok ? "done" : "failed", step.command);
      if (!ran.ok) {
        if (task.status !== "waiting_approval") task.status = "failed";
        task.message = ran.message;
        await saveFoundationRecord(task);
        await rememberStudioTask(task, task.status);
        await emit(task, task.status === "waiting_approval" ? "approval_required" : "task_failed", task.message);
        await saveTask(task);
        return;
      }
    }
  }
  await saveFoundationRecord(task);
  await rememberStudioTask(task, "completed");
  task.stage = "complete";
  task.status = "completed";
  markStep(task, "complete", "done");
  const filesLine = wrote.length ? `${[...new Set(wrote)].join(", ")}를 반영했습니다.` : "파일을 확인했습니다.";
  const drafted = ranOk ? await draftActionFromFoundation(task.projectId) : null;
  task.message = [filesLine, runMessage, drafted?.ok ? drafted.message : ""].filter(Boolean).join(" ");
  await emit(task, "task_completed", task.message);
  await saveTask(task);
}

/** Show the 12 multi-file stages on the plan steps the Studio UI already renders. */
function syncPlanWithMultiFile(task: AgentTask): void {
  const multi = task.verificationResults?.multiFile as MultiFileEvidence | undefined;
  if (!multi) return;
  const stageOf = (id: string) => multi.stages.find((stage) => stage.id === id);
  const toStep = (status: string | undefined): "done" | "failed" | "skipped" =>
    status === "done" ? "done" : status === "failed" ? "failed" : "skipped";
  markStep(task, "observe", toStep(stageOf("context")?.status), stageOf("context")?.detail);
  markStep(task, "plan", toStep(stageOf("plan")?.status === "done" ? "done" : stageOf("requirements")?.status), stageOf("plan")?.detail);
  markStep(task, "scaffold", toStep(stageOf("implement")?.status), stageOf("implement")?.detail);
  markStep(task, "build", toStep(stageOf("types")?.status), stageOf("types")?.detail);
  markStep(task, "test", toStep(stageOf("test")?.status), stageOf("test")?.detail);
  markStep(task, "verify", toStep(stageOf("links")?.status), stageOf("links")?.detail);
  markStep(task, "complete", task.status === "completed" ? "done" : "failed", task.message);
}

async function runNormalLoop(task: AgentTask): Promise<void> {
  await readStudioBrief(task);
  // Normal mode reads the real project. It does not publish an Action.
  task.stage = "observe";
  await emit(task, "stage", "OBSERVE");
  const listed = await executeTool(task, "project.list_files", {});
  await executeTool(task, "project.get_file_tree", {});
  await executeTool(task, "project.get_project_info", {});
  const paths = Array.isArray(listed.output.paths) ? (listed.output.paths as string[]) : [];
  const projectFiles = await listProjectFiles(task.projectId);
  task.observations.push(`files=${paths.length}`, detectStudioExecution(projectFiles).summary);
  if (await runMultiFileDevelopment(task, { shouldStop: () => shouldStop(task) })) {
    syncPlanWithMultiFile(task);
    await saveFoundationRecord(task);
    await rememberStudioTask(task, task.status);
    await saveTask(task);
    return;
  }
  if (planAutonomousCoding(task.userRequest, projectFiles)) {
    await runAutonomousPlan(task, paths);
    return;
  }
  await executeTool(task, "project.inspect", {});
  const ctx = await buildAgentContext(task);
  task.observations.push(ctx.summary);

  task.stage = "plan";
  task.requirements = inferRequirements(task.userRequest, "normal");
  task.acceptanceCriteria = ["파일이 생성되거나 수정된다", "요청 요약 README가 남는다"];
  await executeTool(task, "task.update_plan", { steps: buildInitialPlan("normal") });

  task.stage = "act";
  await executeTool(task, "file.create", {
    path: "NOTES.md",
    contents: `# Studio note\n\nRequest:\n${task.userRequest}\n\nFiles:\n${paths.map((file) => `- ${file}`).join("\n") || "- (empty)"}\n\nThis normal-mode run does not publish an Action.\nUse Rimvio Guide Mode to build a Hub Action.\n`,
  });

  await saveFoundationRecord(task);
  await rememberStudioTask(task, "completed");
  task.stage = "complete";
  task.status = "completed";
  task.message = `파일 ${paths.length}개를 확인하고 작업 기록을 남겼습니다. Action 제작은 Rimvio Guide Mode를 사용하세요.`;
  await emit(task, "task_completed", task.message);
  await saveTask(task);
}

/**
 * Run the coding harness for an already-persisted queued task (async worker path).
 * Does not create a second Agent Runtime — same loops as sync start.
 */
export async function executeQueuedCodingAgentTask(
  taskId: string,
  options?: {
    forceDeterministic?: boolean;
    onProgress?: (task: AgentTask) => Promise<void> | void;
  },
): Promise<AgentTask> {
  const task = await loadTask(taskId);
  if (!task) throw new Error("Task가 없습니다.");
  if (task.status === "cancelled") return task;

  task.status = "running";
  if (!task.executionPlan.length) task.executionPlan = buildInitialPlan(task.mode);
  await saveTask(task);
  await emit(task, "task_started", task.userRequest, { mode: task.mode });
  await options?.onProgress?.(task);

  try {
    await applyModelSelection(task, {
      modelMode: task.modelMode,
      provider: task.selectedProvider,
      model: task.selectedModel,
    });

    const statuses = await listProviderKeyStatuses();
    const hasLlm = Boolean(
      task.selectedProvider &&
        task.selectedModel &&
        statuses.some((row) => row.provider === task.selectedProvider && row.configured),
    );

    if (task.mode === "normal" && !hasLlm) {
      await runNormalLoop(task);
    } else if (hasLlm && !options?.forceDeterministic) {
      task.stage = "plan";
      await emit(task, "stage", "AGENT HARNESS");
      await readStudioBrief(task);
      await options?.onProgress?.(task);
      const llmResult = await runLlmToolLoop(task);
      const afterLoop = task.status as AgentTask["status"];
      if (afterLoop === "waiting_approval" || afterLoop === "cancelled" || afterLoop === "paused") {
        alignHarnessWithTask(task);
        await saveTask(task);
      } else if (llmResult.ok) {
        task.status = "completed";
        task.stage = "complete";
        task.message = `${llmResult.message} · ${task.modelSelectionReason ?? ""}`.trim();
        await emit(task, "task_completed", task.message, {
          provider: task.selectedProvider,
          model: task.selectedModel,
          releaseId: task.releaseId,
          llmUsed: true,
        });
        await saveTask(task);
      } else {
        // Fall through to deterministic Guide scaffold so Studio remains usable if LLM stalls.
        await emit(task, "log", `LLM incomplete: ${llmResult.message} — deterministic Guide loop`);
        if (task.mode === "rimvio_guide" || task.mode === "debug" || task.mode === "review") {
          await runGuideLoop(task);
          const fresh = await loadTask(task.id);
          if (fresh) {
            fresh.message = `${fresh.message} (LLM attempted: ${llmResult.message})`;
            fresh.llmUsed = task.llmUsed;
            fresh.selectedProvider = task.selectedProvider;
            fresh.selectedModel = task.selectedModel;
            fresh.modelSelectionReason = task.modelSelectionReason;
            await saveTask(fresh);
          }
        } else {
          task.status = "failed";
          task.message = llmResult.message;
          await emit(task, "task_failed", task.message);
          await saveTask(task);
        }
      }
    } else if (task.mode === "rimvio_guide" || task.mode === "debug" || task.mode === "review") {
      await emit(task, "log", "No configured LLM for selection — deterministic Guide loop (not a mock LLM)");
      await runGuideLoop(task);
      const fresh = await loadTask(task.id);
      if (fresh) {
        fresh.message = `${fresh.message} · LLM not used (configure API keys for GPT/Claude/Gemini/Grok).`;
        fresh.modelSelectionReason = task.modelSelectionReason;
        await saveTask(fresh);
      }
    } else {
      await runNormalLoop(task);
    }
  } catch (error) {
    task.status = "failed";
    task.message = error instanceof Error ? error.message : "agent failed";
    await emit(task, "task_failed", task.message);
    await saveTask(task);
  }

  const finished = (await loadTask(task.id)) ?? task;
  alignHarnessWithTask(finished);
  await saveTask(finished);
  await options?.onProgress?.(finished);
  return finished;
}

/** Sync helper for existing tests — prefer enqueueCodingAgentTask for HTTP. */
export async function startCodingAgentTask(input: {
  projectId: string;
  userRequest: string;
  mode?: AgentMode;
  maxIterations?: number;
  modelMode?: ModelSelectionMode;
  provider?: LLMProviderId | null;
  model?: string | null;
  /** Studio supplier only. The product agent must not start this task. */
  audience?: "studio" | "product";
  forceDeterministic?: boolean;
}): Promise<AgentTask> {
  if (input.audience === "product") {
    throw new Error("메인 에이전트는 Studio 코딩을 실행하지 않습니다.");
  }
  const task = await createEmptyTask(input);
  task.status = "queued";
  task.executionPlan = buildInitialPlan(task.mode);
  task.modelMode = input.modelMode ?? "auto";
  task.selectedProvider = input.provider ?? null;
  task.selectedModel = input.model ?? null;
  await saveTask(task);
  return executeQueuedCodingAgentTask(task.id, { forceDeterministic: input.forceDeterministic });
}

export async function switchTaskModel(
  taskId: string,
  input: { modelMode: ModelSelectionMode; provider?: LLMProviderId | null; model?: string | null },
): Promise<AgentTask | null> {
  const task = await loadTask(taskId);
  if (!task) return null;
  await applyModelSelection(task, input);
  await emit(task, "log", `Model switched — task state preserved`, {
    provider: task.selectedProvider,
    model: task.selectedModel,
  });
  return task;
}

export async function pauseTask(taskId: string): Promise<AgentTask | null> {
  const task = await loadTask(taskId);
  if (!task || task.status !== "running") return task;
  task.status = "paused";
  task.pausedAt = new Date().toISOString();
  await saveTask(task);
  await emit(task, "task_paused", "paused by user");
  const { loadStudioJob, saveStudioJob } = await import("@/lib/action-platform/coding-agent/async-job/job-store");
  const job = await loadStudioJob(taskId);
  if (job) {
    job.status = "awaiting_approval";
    job.leaseExpiresAt = null;
    job.workerId = null;
    job.fenceToken += 1;
    job.progress = { ...job.progress, message: "paused — worker yielded" };
    await saveStudioJob(job);
  }
  return task;
}

export async function resumeTask(taskId: string): Promise<AgentTask | null> {
  const task = await loadTask(taskId);
  if (!task || (task.status !== "paused" && task.status !== "waiting_approval")) return task;
  task.status = "queued";
  task.pausedAt = null;
  task.message = "queued for resume";
  await saveTask(task);
  await emit(task, "task_resumed", "resumed by user — requeued");
  const { requeueStudioJobForResume } = await import("@/lib/action-platform/coding-agent/async-job/cas-claim");
  const { scheduleStudioJobWorker } = await import("@/lib/action-platform/coding-agent/async-job/worker");
  const { loadStudioJob } = await import("@/lib/action-platform/coding-agent/async-job/job-store");
  if (await loadStudioJob(taskId)) {
    await requeueStudioJobForResume(taskId);
    scheduleStudioJobWorker({ projectId: task.projectId });
    return (await loadTask(taskId)) ?? task;
  }
  // No async job row (legacy sync task) — run harness inline.
  return executeQueuedCodingAgentTask(taskId, { forceDeterministic: true });
}

/**
 * Record a human decision on one pending approval. Does not resume the task — see `resolveApproval`.
 * Only a user action reaches this; the harness never self-approves.
 */
export async function resolveApprovalDecision(input: {
  taskId: string;
  approvalId: string;
  decision: "approve" | "reject";
  by?: string;
}): Promise<AgentTask | null> {
  const task = await loadTask(input.taskId);
  if (!task) return null;
  const request = task.approvalRequests.find((item) => item.id === input.approvalId);
  if (!request) throw new Error("approval not found");
  if (request.status !== "pending") throw new Error(`approval already ${request.status}`);
  request.status = input.decision === "approve" ? "approved" : "rejected";
  request.resolvedAt = new Date().toISOString();
  request.resolvedBy = input.by ?? "studio-user";
  task.message = `approval ${request.status}: ${request.message}`;
  await saveTask(task);
  await emit(task, "approval_resolved", task.message, { approvalId: request.id, decision: request.status, tool: request.tool });
  return task;
}

/** Resolve one approval, then resume the task through the normal async requeue path. */
export async function resolveApproval(input: {
  taskId: string;
  approvalId: string;
  decision: "approve" | "reject";
  by?: string;
}): Promise<AgentTask | null> {
  const resolved = await resolveApprovalDecision(input);
  if (!resolved) return null;
  return resumeTask(input.taskId);
}

export async function cancelTask(taskId: string): Promise<AgentTask | null> {
  const task = await loadTask(taskId);
  if (!task) return null;
  killTaskProcesses(taskId);
  task.status = "cancelled";
  task.cancelledAt = new Date().toISOString();
  task.message = "cancelled by user";
  alignHarnessWithTask(task);
  await saveTask(task);
  await emit(task, "task_cancelled", task.message);
  const { markStudioJobCancelled } = await import("@/lib/action-platform/coding-agent/async-job/cas-claim");
  await markStudioJobCancelled(taskId);
  return task;
}

export async function restoreCheckpoint(taskId: string, checkpointId: string): Promise<AgentTask | null> {
  const task = await loadTask(taskId);
  if (!task) return null;
  const checkpoint = task.checkpoints.find((item) => item.id === checkpointId);
  if (!checkpoint) throw new Error("checkpoint not found");
  for (const [rel, contents] of Object.entries(checkpoint.files)) {
    await executeTool(task, "file.create", { path: rel, contents });
  }
  task.message = `restored checkpoint ${checkpointId}`;
  await saveTask(task);
  await emit(task, "checkpoint", task.message, { checkpointId, restored: true });
  return task;
}

/** Compatibility wrapper for existing Studio API / tests. */
export async function runCodingAgentViaOrchestrator(
  projectId: string,
  utterance: string,
): Promise<{
  projectId: string;
  status: "ready" | "needs_fix";
  phases: Phase[];
  changes: FileChange[];
  guideline: { passed: boolean; issues: string[] };
  execution: import("@/lib/action-platform/types").ExecutionRecord | null;
  releaseId: string | null;
  message: string;
  taskId: string;
}> {
  const before = new Map((await listProjectFiles(projectId)).map((file) => [file.path, file.contents]));
  const task = await startCodingAgentTask({
    projectId,
    userRequest: utterance,
    mode: "rimvio_guide",
    forceDeterministic: true,
  });
  const after = await listProjectFiles(projectId);
  const changes: FileChange[] = after
    .filter((file) => before.get(file.path) !== file.contents)
    .map((file) => ({ path: file.path, before: before.get(file.path) ?? null, after: file.contents }));

  const phases: Phase[] = task.executionPlan.map((step) => ({
    id: step.id,
    label: step.title,
    status: step.status === "done" ? "done" : step.status === "failed" ? "failed" : step.status === "skipped" ? "skipped" : "failed",
    detail: step.detail ?? step.status,
  }));

  let execution = null as import("@/lib/action-platform/types").ExecutionRecord | null;
  if (task.executionId) {
    const { readExecution } = await import("@/lib/action-platform/runtime");
    execution = await readExecution(task.executionId);
  }

  const ready = task.status === "completed" && task.guideline?.passed === true && task.verificationResults?.verified === true;
  return {
    projectId,
    status: ready ? "ready" : "needs_fix",
    phases,
    changes,
    guideline: task.guideline ?? { passed: false, issues: [task.message] },
    execution,
    releaseId: task.releaseId,
    message: task.message,
    taskId: task.id,
  };
}
