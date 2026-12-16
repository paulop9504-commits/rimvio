/**
 * Deterministic multi-file executor (12 stages) for the Studio coding agent.
 * Every read, write and run goes through `executeTool`, so each step gets Phase 9 schema validation,
 * a tool execution record and evidence. There is no second runtime: the orchestrator calls this
 * from the same normal loop that already runs the autonomous plan.
 */
import { deleteProjectFile, listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import {
  applyFileGroup,
  lineDiffStats,
  linkProblems,
  MULTI_FILE_CYCLE,
  multiFileApplyHooks,
  multiFilePlanHandoff,
  planMultiFileDevelopment,
  reviewDependencyChange,
  syntaxDiagnostics,
  type DependencyReview,
  type MultiFileEvidence,
  type MultiFileGroup,
  type MultiFilePlan,
  type ProjectSource,
} from "@/lib/action-platform/coding-agent/multi-file";
import { appendEvent, saveCheckpoint, saveTask } from "@/lib/action-platform/coding-agent/task-store";
import { executeTool } from "@/lib/action-platform/coding-agent/tools";
import type { AgentTask } from "@/lib/action-platform/coding-agent/types";

type StageId = (typeof MULTI_FILE_CYCLE)[number]["id"];

const EMPTY_DEPENDENCY: DependencyReview = {
  newPackages: [],
  lockfileChanged: false,
  approvalRequired: false,
  message: "",
};

async function readFile(projectId: string, filePath: string): Promise<string | null> {
  const found = (await listProjectFiles(projectId)).find((file) => file.path === filePath);
  return found ? found.contents : null;
}

function untrack(task: AgentTask, filePath: string): void {
  task.createdFiles = task.createdFiles.filter((item) => item !== filePath);
  task.modifiedFiles = task.modifiedFiles.filter((item) => item !== filePath);
}

/**
 * Undo only what this run wrote. A file changed by someone else after we wrote it is left alone and reported.
 * This is the executor undoing its own writes, so it does not go through the delete approval gate.
 */
async function rollbackApplied(
  task: AgentTask,
  applied: MultiFileGroup[],
  reason: string,
): Promise<{ restored: string[]; kept: string[] }> {
  const restored: string[] = [];
  const kept: string[] = [];
  for (const group of [...applied].reverse()) {
    const current = await readFile(task.projectId, group.path);
    if (current !== group.next) {
      kept.push(group.path);
      continue;
    }
    if (group.created) await deleteProjectFile(task.projectId, group.path);
    else await writeProjectFile(task.projectId, group.path, group.base);
    untrack(task, group.path);
    restored.push(group.path);
  }
  await appendEvent(task.id, {
    type: "log",
    stage: "repair",
    message: `되돌림: ${reason}`,
    data: { restored, kept },
  });
  return { restored, kept };
}

async function diskDiffs(
  projectId: string,
  paths: string[],
  base: Map<string, string>,
): Promise<MultiFileEvidence["diskDiffs"]> {
  const now = new Map((await listProjectFiles(projectId)).map((file) => [file.path, file.contents]));
  const rows: MultiFileEvidence["diskDiffs"] = [];
  for (const filePath of paths) {
    const before = base.get(filePath) ?? "";
    const after = now.get(filePath) ?? "";
    if (before === after) continue;
    rows.push({ path: filePath, ...lineDiffStats(before, after) });
  }
  return rows;
}

/**
 * Returns false when the request is not a multi-file development request (nothing was touched).
 * Otherwise runs the cycle, leaves `task.status` completed/failed with `verificationResults.multiFile`, and returns true.
 */
export async function runMultiFileDevelopment(
  task: AgentTask,
  options: { shouldStop: () => Promise<boolean> },
): Promise<boolean> {
  const startFiles = await listProjectFiles(task.projectId);
  if (planMultiFileDevelopment(task.userRequest, startFiles) === null) return false;

  const evidence: MultiFileEvidence = {
    stages: MULTI_FILE_CYCLE.map((stage) => ({ id: stage.id, status: "pending", detail: "" })),
    related: [],
    created: [],
    modified: [],
    attemptedDiffs: [],
    diskDiffs: [],
    dependency: { ...EMPTY_DEPENDENCY },
    links: [],
    syntax: [],
    command: null,
    testPassed: false,
    partial: null,
  };
  const mark = (id: StageId, status: "running" | "done" | "failed" | "skipped", detail = "") => {
    const stage = evidence.stages.find((item) => item.id === id);
    if (stage) {
      stage.status = status;
      if (detail) stage.detail = detail;
    }
  };

  let plan: MultiFilePlan | null = null;
  let base = new Map<string, string>();
  const applied: MultiFileGroup[] = [];
  const attempted: MultiFileGroup[] = [];

  const conclude = async (ok: boolean, message: string): Promise<true> => {
    task.stage = "verify";
    mark("diff", "running");
    const inspected = await executeTool(task, "code.inspect_diff", {});
    if (plan) {
      evidence.attemptedDiffs = attempted.map((group) => ({ path: group.path, ...lineDiffStats(group.base, group.next) }));
      evidence.diskDiffs = await diskDiffs(task.projectId, plan.targets, base);
    }
    mark(
      "diff",
      inspected.ok ? "done" : "failed",
      `${evidence.diskDiffs.length}개 파일이 디스크에서 바뀌어 있습니다.`,
    );
    mark("report", "done", message);
    for (const stage of evidence.stages) if (stage.status === "pending") stage.status = "skipped";
    task.verificationResults = { ...(task.verificationResults ?? {}), multiFile: evidence };
    task.stage = "complete";
    task.status = ok ? "completed" : "failed";
    task.message = message;
    await appendEvent(task.id, {
      type: ok ? "task_completed" : "task_failed",
      stage: task.stage,
      message,
      data: { multiFile: { stages: evidence.stages, partial: evidence.partial } },
    });
    await saveTask(task);
    return true;
  };

  task.stage = "plan";
  const planned = await executeTool(task, "code.plan_multi_file", { request: task.userRequest });
  plan = multiFilePlanHandoff.get(task.id) ?? null;
  multiFilePlanHandoff.delete(task.id);
  if (!planned.ok || !plan) {
    const dependency = planned.output.dependency as DependencyReview | null | undefined;
    if (dependency) evidence.dependency = dependency;
    mark("requirements", "failed", planned.message);
    plan = null;
    return conclude(false, planned.message);
  }
  evidence.related = plan.related;
  evidence.dependency = plan.dependency;
  evidence.command = plan.command;
  mark("requirements", "done", plan.requirements.join(" / "));

  task.requirements = plan.requirements;
  mark("context", "running");
  const listed = await executeTool(task, "project.list_files", {});
  const total = Array.isArray(listed.output.paths) ? listed.output.paths.length : startFiles.length;
  mark("context", "done", `프로젝트 파일 ${total}개 중 관련 ${plan.related.length}개: ${plan.related.join(", ")}`);
  mark("targets", "done", plan.targets.join(", "));
  mark("plan", "done", plan.summary);
  mark("analyze", "done", plan.analysis.join(" "));

  if (plan.dependency.approvalRequired) {
    mark("plan", "failed", plan.dependency.message);
    return conclude(false, plan.dependency.message);
  }

  task.stage = "act";
  const snapshot = await listProjectFiles(task.projectId);
  base = new Map(snapshot.map((file) => [file.path, file.contents]));
  const checkpointFiles: Record<string, string> = {};
  for (const group of plan.groups) {
    if (!group.created) checkpointFiles[group.path] = base.get(group.path) ?? "";
  }
  await saveCheckpoint(task, `multi-file 변경 전 (${plan.targets.join(", ")})`, checkpointFiles);

  mark("implement", "running");
  for (const group of plan.groups) {
    if (await options.shouldStop()) {
      const undone = await rollbackApplied(task, applied, "작업이 중단되었습니다");
      evidence.partial = {
        path: group.path,
        applied: applied.map((item) => item.path),
        restored: undone.kept.length === 0,
        message: "작업이 중단되어 적용한 파일을 되돌렸습니다.",
      };
      mark("implement", "failed", evidence.partial.message);
      evidence.diskDiffs = await diskDiffs(task.projectId, plan.targets, base);
      for (const stage of evidence.stages) if (stage.status === "pending") stage.status = "skipped";
      task.verificationResults = { ...(task.verificationResults ?? {}), multiFile: evidence };
      await saveTask(task);
      return true;
    }
    attempted.push(group);
    await multiFileApplyHooks.beforePath?.(group.path);
    const current = await readFile(task.projectId, group.path);
    const judged = applyFileGroup(current, group);
    let failure = judged.ok ? null : judged.message;
    if (judged.ok) {
      const written = group.created
        ? await executeTool(task, "file.create", { path: group.path, contents: group.next })
        : await executeTool(task, "file.patch", {
            path: group.path,
            find: group.hunk?.find ?? "",
            replace: group.hunk?.replace ?? "",
          });
      if (!written.ok) failure = written.message;
      else applied.push(group);
    }
    if (failure) {
      const undone = await rollbackApplied(task, applied, `${group.path}: ${failure}`);
      const whole = undone.kept.length === 0;
      const message = `${group.path}: ${failure} 이미 적용한 파일 ${applied.length}개를 ${
        whole ? "되돌렸습니다." : `일부만 되돌렸습니다. 직접 바뀐 ${undone.kept.join(", ")}는 그대로 두었습니다.`
      }`;
      evidence.partial = { path: group.path, applied: applied.map((item) => item.path), restored: whole, message };
      mark("implement", "failed", message);
      return conclude(false, message);
    }
  }
  evidence.created = applied.filter((group) => group.created).map((group) => group.path);
  evidence.modified = applied.filter((group) => !group.created).map((group) => group.path);
  mark("implement", "done", `${applied.length}개 파일을 반영했습니다.`);

  const verifyFailure = async (stage: StageId, message: string): Promise<true> => {
    mark(stage, "failed", message);
    const undone = await rollbackApplied(task, applied, message);
    const whole = undone.kept.length === 0;
    mark("repair", "done", whole ? `검증 실패로 ${applied.length}개 파일을 되돌렸습니다.` : "일부만 되돌렸습니다.");
    return conclude(
      false,
      `${message} ${whole ? "반영한 변경을 모두 되돌렸습니다." : `일부만 되돌렸습니다. 직접 바뀐 ${undone.kept.join(", ")}는 그대로 두었습니다.`}`,
    );
  };

  task.stage = "verify";
  mark("links", "running");
  const after: ProjectSource[] = await listProjectFiles(task.projectId);
  evidence.dependency = reviewDependencyChange(snapshot, after);
  if (evidence.dependency.approvalRequired) {
    return verifyFailure("links", evidence.dependency.message);
  }
  if (evidence.dependency.lockfileChanged) {
    return verifyFailure("links", "lockfile이 바뀌어 승인이 필요합니다. 이 실행은 lockfile을 바꾸지 않습니다.");
  }
  evidence.links = linkProblems(after, plan);
  if (evidence.links.length) {
    return verifyFailure("links", `파일 간 연결에 문제가 있습니다: ${evidence.links.join("; ")}`);
  }
  mark("links", "done", "연결과 의존성이 맞습니다.");

  mark("types", "running");
  const targetFiles = after.filter((file) => plan!.targets.includes(file.path));
  evidence.syntax = syntaxDiagnostics(targetFiles);
  const checkFailures: string[] = [];
  for (const file of targetFiles) {
    if (!/\.(js|mjs|cjs)$/.test(file.path)) continue;
    const checked = await executeTool(task, "terminal.run", { command: `node --check ${file.path}` });
    if (!checked.ok) checkFailures.push(`${file.path}: ${checked.message}`);
  }
  if (evidence.syntax.length || checkFailures.length) {
    return verifyFailure("types", `문법 검사에 실패했습니다: ${[...evidence.syntax, ...checkFailures].join("; ")}`);
  }
  mark("types", "done", `${targetFiles.length}개 파일의 문법을 확인했습니다.`);

  mark("test", "running");
  const ran = await executeTool(task, "terminal.run", { command: plan.command });
  evidence.testPassed = ran.ok;
  task.testResults = { command: plan.command, ok: ran.ok, message: ran.message };
  if (!ran.ok) {
    return verifyFailure("test", `테스트 \`${plan.command}\`가 실패했습니다: ${ran.message}`);
  }
  mark("test", "done", plan.command);
  mark("repair", "skipped", "고칠 오류가 없습니다.");

  const touched = [...evidence.created, ...evidence.modified];
  return conclude(true, `${touched.join(", ")}를 반영하고 \`${plan.command}\`가 통과했습니다.`);
}
