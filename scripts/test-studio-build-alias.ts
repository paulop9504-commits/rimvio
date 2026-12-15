import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeTool } from "../lib/action-platform/coding-agent/tools";
import { createEmptyTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, writeProjectFile } from "../lib/action-platform/studio";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-build-alias-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("빌드");
    const task = await createEmptyTask({ projectId: project.id, userRequest: "빌드", mode: "normal" });
    const missing = await executeTool(task, "terminal.run", { command: "build" });
    assert.equal(missing.ok, false);

    await writeProjectFile(
      project.id,
      "package.json",
      JSON.stringify({ scripts: { build: "node -e \"console.log('built-ok')\"" } }),
    );
    const built = await executeTool(task, "terminal.run", { command: "build" });
    assert.equal(built.ok, true, `${built.message}\n${String(built.output.stderr ?? "")}`);
    assert.match(`${String(built.output.stdout ?? "")}\n${task.terminalLog ?? ""}`, /built-ok/);

    await writeProjectFile(
      project.id,
      "package.json",
      JSON.stringify({ scripts: { build: "node ../outside.js" } }),
    );
    const blocked = await executeTool(task, "terminal.run", { command: "build" });
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /밖|위험/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio build alias ok");
}

void main();
