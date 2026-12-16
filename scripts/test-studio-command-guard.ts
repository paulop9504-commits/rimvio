import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assessCommand } from "../lib/action-platform/coding-agent/foundation";
import { cancelTask } from "../lib/action-platform/coding-agent/orchestrator";
import { executeTool } from "../lib/action-platform/coding-agent/tools";
import { createEmptyTask, loadTask, saveTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject } from "../lib/action-platform/studio";

assert.equal(assessCommand('node "../outside.js"').decision, "block");
assert.equal(assessCommand("python -c \"open('C:/Windows/note.txt','w')\"").decision, "block");
assert.equal(assessCommand("python -c \"print(1)\"").decision, "allow");
assert.equal(assessCommand("node -e \"require('child_process').exec('dir')\"").decision, "block");
assert.equal(assessCommand("git push").decision, "block");
assert.equal(assessCommand("node --check src/format.js").decision, "allow");
assert.equal(assessCommand("node src/format.test.ts").decision, "allow");
assert.equal(assessCommand("format c:").decision, "block");
assert.equal(assessCommand("format.com c:").decision, "block");
assert.equal(assessCommand("python -c \"print(1)\" && format d:").decision, "block");
assert.equal(assessCommand("node --check src/format.js; format c:").decision, "block");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-command-guard-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("검수");
    const task = await createEmptyTask({ projectId: project.id, userRequest: "검수", mode: "normal" });
    task.status = "running";
    await saveTask(task);
    await cancelTask(task.id);
    task.status = "completed";
    task.message = "resurrected";
    await saveTask(task);
    assert.equal((await loadTask(task.id))?.status, "cancelled");

    const secret = await executeTool(task, "project.write_file", { path: "secret.txt", contents: "no" });
    assert.equal(secret.ok, false);
    const quoted = await executeTool(task, "terminal.run", { command: 'node "../outside.js"' });
    assert.equal(quoted.ok, false);
    assert.equal((await loadTask(task.id))?.status, "cancelled");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio command guard ok");
}

void main();
