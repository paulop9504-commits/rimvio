import { readdir } from "node:fs/promises";
import path from "node:path";
import { ensureDir, newId, platformRoot, readJson, writeJson } from "@/lib/action-platform/store";
import type { AgentEvent, AgentTask, Checkpoint } from "@/lib/action-platform/coding-agent/types";

function tasksRoot(): string {
  return path.join(platformRoot(), "agent-tasks");
}

function taskDir(taskId: string): string {
  return path.join(tasksRoot(), taskId);
}

export async function createEmptyTask(input: {
  projectId: string;
  userRequest: string;
  mode?: AgentTask["mode"];
  maxIterations?: number;
}): Promise<AgentTask> {
  const now = new Date().toISOString();
  const task: AgentTask = {
    id: newId("task"),
    projectId: input.projectId,
    userRequest: input.userRequest.trim(),
    mode: input.mode ?? "rimvio_guide",
    status: "queued",
    stage: "observe",
    requirements: [],
    acceptanceCriteria: [],
    executionPlan: [],
    currentStepId: null,
    completedSteps: [],
    modifiedFiles: [],
    createdFiles: [],
    observations: [],
    errorHistory: [],
    repairAttempts: [],
    toolCalls: [],
    testResults: null,
    verificationResults: null,
    guideline: null,
    executionId: null,
    releaseId: null,
    checkpoints: [],
    approvalRequests: [],
    iteration: 0,
    maxIterations: input.maxIterations ?? 30,
    maxSameErrorRepairs: 3,
    sameErrorStreak: 0,
    lastErrorFingerprint: null,
    message: "queued",
    createdAt: now,
    updatedAt: now,
    pausedAt: null,
    cancelledAt: null,
    modelMode: "auto",
    selectedProvider: null,
    selectedModel: null,
    modelSelectionReason: null,
    browserSessionId: null,
    llmUsed: false,
    terminalLog: null,
    harness: null,
    harnessPhase: "idle",
    reasoning: null,
    toolExecutions: [],
    selfCorrection: null,
  };
  await ensureDir(path.join(taskDir(task.id), "events"));
  await saveTask(task);
  return task;
}

const saveTail = new Map<string, Promise<void>>();

async function persistTask(task: AgentTask): Promise<void> {
  const stored = await loadTask(task.id);
  if (stored?.status === "cancelled" && task.status !== "cancelled") {
    task.status = "cancelled";
    task.cancelledAt = stored.cancelledAt;
    task.message = stored.message || task.message;
  }
  task.updatedAt = new Date().toISOString();
  await ensureDir(taskDir(task.id));
  await writeJson(path.join(taskDir(task.id), "task.json"), task);
}

export async function saveTask(task: AgentTask): Promise<void> {
  const previous = saveTail.get(task.id) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => persistTask(task));
  saveTail.set(task.id, run.then(() => undefined, () => undefined));
  await run;
}

export async function loadTask(taskId: string): Promise<AgentTask | null> {
  return readJson<AgentTask>(path.join(taskDir(taskId), "task.json"));
}

export async function listTasksForProject(projectId: string): Promise<AgentTask[]> {
  let ids: string[] = [];
  try {
    ids = await readdir(tasksRoot());
  } catch {
    return [];
  }
  const tasks: AgentTask[] = [];
  for (const id of ids) {
    const task = await loadTask(id);
    if (task?.projectId === projectId) tasks.push(task);
  }
  return tasks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function appendEvent(taskId: string, event: Omit<AgentEvent, "id" | "taskId" | "at"> & { at?: string }): Promise<AgentEvent> {
  const full: AgentEvent = {
    id: newId("evt"),
    taskId,
    at: event.at ?? new Date().toISOString(),
    type: event.type,
    stage: event.stage,
    message: event.message,
    data: event.data,
  };
  await ensureDir(path.join(taskDir(taskId), "events"));
  await writeJson(path.join(taskDir(taskId), "events", `${full.id}.json`), full);
  return full;
}

export async function listEvents(taskId: string, afterId?: string): Promise<AgentEvent[]> {
  const dir = path.join(taskDir(taskId), "events");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const events: AgentEvent[] = [];
  for (const name of names) {
    const event = await readJson<AgentEvent>(path.join(dir, name));
    if (event) events.push(event);
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  if (!afterId) return events;
  const idx = events.findIndex((event) => event.id === afterId);
  return idx >= 0 ? events.slice(idx + 1) : events;
}

export async function saveCheckpoint(task: AgentTask, label: string, files: Record<string, string>): Promise<Checkpoint> {
  const checkpoint: Checkpoint = {
    id: newId("chk"),
    at: new Date().toISOString(),
    label,
    files,
  };
  task.checkpoints.push(checkpoint);
  await ensureDir(path.join(taskDir(task.id), "checkpoints"));
  await writeJson(path.join(taskDir(task.id), "checkpoints", `${checkpoint.id}.json`), checkpoint);
  await saveTask(task);
  await appendEvent(task.id, {
    type: "checkpoint",
    stage: task.stage,
    message: `Checkpoint: ${label}`,
    data: { checkpointId: checkpoint.id, fileCount: Object.keys(files).length },
  });
  return checkpoint;
}

export async function loadCheckpoint(taskId: string, checkpointId: string): Promise<Checkpoint | null> {
  return readJson<Checkpoint>(path.join(taskDir(taskId), "checkpoints", `${checkpointId}.json`));
}

export async function saveHarnessEvidence(
  taskId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await ensureDir(taskDir(taskId));
  await writeJson(path.join(taskDir(taskId), "harness-evidence.json"), {
    ...payload,
    savedAt: new Date().toISOString(),
  });
}
