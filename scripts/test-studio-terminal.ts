import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  listProjectProcesses,
  runFoundationCommand,
  stopProjectProcess,
} from "../lib/action-platform/coding-agent/foundation";
import { detectStudioExecution } from "../lib/action-platform/studio-execution";
import { createProject, writeProjectFile } from "../lib/action-platform/studio";

const profile = detectStudioExecution([
  { path: "package.json", contents: JSON.stringify({ scripts: { test: "node -e \"console.log(1)\"", build: "node ../out.js" } }) },
  { path: "app.py", contents: "print(1)\n" },
  { path: "main.ts", contents: "export {}\n" },
]);
assert.deepEqual(profile.languages, ["node", "python"]);
assert.equal(profile.commands.some((item) => item.command === "npm run test"), true);
assert.equal(profile.commands.some((item) => item.command === "npm run build"), false);
assert.ok(profile.unsupported.some((item) => item.includes("ts") || item.includes("build")));

async function waitFor(projectId: string, processId: string, status: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const found = listProjectProcesses(projectId).find((item) => item.id === processId);
    if (found?.status === status) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`process did not become ${status}`);
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-terminal-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("실행");
    await writeProjectFile(project.id, "hello.js", "console.log('node-ok')\n");
    await writeProjectFile(project.id, "hello.py", "print('py-ok')\n");
    await writeProjectFile(
      project.id,
      "package.json",
      JSON.stringify({ scripts: { test: "node -e \"console.log('npm-ok')\"" } }),
    );

    const nodeRun = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "node hello.js",
      approved: false,
    });
    assert.equal(nodeRun.ok, true, nodeRun.message);
    assert.match(String(nodeRun.output.stdout), /node-ok/);
    assert.equal(nodeRun.output.exitCode, 0);

    const pythonRun = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "python hello.py",
      approved: false,
    });
    assert.equal(pythonRun.ok, true, pythonRun.message);
    assert.match(String(pythonRun.output.stdout), /py-ok/);

    const npmRun = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "npm run test",
      approved: false,
    });
    assert.equal(npmRun.ok, true, `${npmRun.message}\n${String(npmRun.output.stderr ?? "")}`);
    assert.match(`${String(npmRun.output.stdout)}\n${String(npmRun.output.stderr)}`, /npm-ok/);

    const blocked = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "node ../outside.js",
      approved: false,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.output.decision, "block");

    const failing = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "node missing.js",
      approved: false,
    });
    assert.equal(failing.ok, false);
    assert.notEqual(failing.output.exitCode, 0);

    const started = await runFoundationCommand({
      projectId: project.id,
      taskId: "studio-terminal",
      command: "node -e \"setInterval(() => {}, 1000)\"",
      approved: false,
      wait: false,
    });
    assert.equal(started.ok, true);
    assert.equal(started.message, "실행을 시작했습니다.");
    const processId = String(started.output.processId);
    assert.equal(listProjectProcesses(project.id).find((item) => item.id === processId)?.status, "running");
    assert.equal(stopProjectProcess(project.id, processId).ok, true);
    await waitFor(project.id, processId, "killed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio terminal ok");
}

void main();
