import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { repairSumCheck, runFoundationCommand } from "../lib/action-platform/coding-agent/foundation";
import { executeTool } from "../lib/action-platform/coding-agent/tools";
import { cancelTask } from "../lib/action-platform/coding-agent/orchestrator";
import { createEmptyTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-foundation-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("코딩 기반");
    const task = await createEmptyTask({
      projectId: project.id,
      userRequest: "프로젝트 구조를 설명해",
      mode: "normal",
    });
    await writeProjectFile(project.id, "src/note.txt", "alpha");
    await writeProjectFile(project.id, "src/readme.md", "매출 분석");

    const listed = await executeTool(task, "project.list_files", {});
    const tree = await executeTool(task, "project.get_file_tree", {});
    const info = await executeTool(task, "project.get_project_info", {});
    const found = await executeTool(task, "project.search_code", { query: "매출" });
    assert.equal(listed.ok, true);
    assert.ok((listed.output.paths as string[]).includes("src/note.txt"));
    assert.match(JSON.stringify(tree.output.tree), /note\.txt/);
    assert.equal(info.ok, true);
    assert.equal(found.ok, true);
    assert.match(JSON.stringify(found.output.hits), /readme\.md/);

    const patched = await executeTool(task, "project.apply_patch", {
      path: "src/note.txt",
      find: "alpha",
      replace: "beta",
    });
    assert.equal(patched.ok, true);
    const read = await executeTool(task, "project.read_file", { path: "src/note.txt" });
    assert.equal(read.output.contents, "beta");

    await executeTool(task, "project.write_file", {
      path: "lib.js",
      contents: "exports.value = 2;\n",
    });
    await executeTool(task, "project.write_file", {
      path: "main.js",
      contents: 'const { value } = require("./lib");\nif (value !== 2) process.exit(1);\nconsole.log("built");\n',
    });
    const built = await executeTool(task, "terminal.run", { command: "node main.js" });
    assert.equal(built.ok, true, String(built.output.stderr ?? built.message));
    assert.match(String(built.output.stdout), /built/);
    const output = await executeTool(task, "terminal.get_output", { processId: built.output.processId });
    assert.equal(output.ok, true);

    await writeProjectFile(project.id, "add.js", "exports.sum = (a, b) => a - b;\n");
    await writeProjectFile(
      project.id,
      "check.js",
      'const { sum } = require("./add");\nif (sum(1, 2) !== 3) { console.error("AssertionError: expected 3"); process.exit(1); }\nconsole.log("ok");\n',
    );
    const repaired = await repairSumCheck(task, "node check.js");
    assert.equal(repaired.ok, true, repaired.message);
    const fixed = (await listProjectFiles(project.id)).find((file) => file.path === "add.js");
    assert.match(fixed?.contents ?? "", /a \+ b/);
    const results = await executeTool(task, "test.get_results", {});
    assert.equal(results.ok, true);

    const outside = await executeTool(task, "project.write_file", { path: "../outside.txt", contents: "no" });
    assert.equal(outside.ok, false);
    const dangerous = await executeTool(task, "terminal.run", { command: "git push" });
    assert.equal(dangerous.ok, false);
    assert.match(dangerous.message, /위험/);
    const escape = await executeTool(task, "terminal.run", { command: "node ../outside.js" });
    assert.equal(escape.ok, false);

    const removal = await executeTool(task, "file.delete", { path: "src/note.txt" });
    assert.equal(removal.ok, false);
    assert.match(removal.message, /approval/);
    const removed = await executeTool(task, "file.delete", { path: "src/note.txt", approved: true });
    assert.equal(removed.ok, true);
    assert.equal((await listProjectFiles(project.id)).some((file) => file.path === "src/note.txt"), false);

    const running = runFoundationCommand({
      projectId: project.id,
      taskId: task.id,
      command: 'python -c "import time; time.sleep(30)"',
      approved: false,
    });
    await delay(400);
    const cancelled = await cancelTask(task.id);
    assert.equal(cancelled?.status, "cancelled");
    const stopped = await running;
    assert.notEqual(stopped.output.status, "running");

    const recordPath = path.join(root, "projects", project.id, "foundation.json");
    const { saveFoundationRecord } = await import("../lib/action-platform/coding-agent/foundation");
    await saveFoundationRecord(task);
    const record = JSON.parse(await readFile(recordPath, "utf8")) as { changedFiles: string[]; tools: unknown[]; repairs: unknown[] };
    assert.ok(record.changedFiles.includes("lib.js"));
    assert.ok(record.tools.length > 0);
    assert.ok(record.repairs.length > 0);

    await runFoundationCommand({ projectId: project.id, taskId: task.id, command: "git init", approved: true });
    const gitStatus = await executeTool(task, "git.status", {});
    if (!gitStatus.ok) {
      assert.match(gitStatus.message, /Git|작업 공간/);
    } else {
      assert.equal(gitStatus.output.confined, undefined);
      assert.doesNotMatch(String(gitStatus.output.stdout ?? ""), /package\.json/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio coding foundation ok");
}

void main();