import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { draftActionFromFoundation } from "../lib/action-platform/coding-agent/action-draft";
import { startCodingAgentTask } from "../lib/action-platform/coding-agent/orchestrator";
import { loadFixture } from "../lib/action-platform/fixtures";
import { executeAction } from "../lib/action-platform/runtime";
import { listActions } from "../lib/action-platform/registry";
import { createProject, getProject, listProjectFiles, publishProject, writeProjectFile } from "../lib/action-platform/studio";
import { writeJson } from "../lib/action-platform/store";
import type { ActionManifest } from "../lib/action-platform/types";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-action-draft-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const summed = await createProject("합계 초안");
    await writeProjectFile(summed.id, "sales.csv", "월,매출\n3월,100\n4월,250\n");
    const task = await startCodingAgentTask({
      projectId: summed.id,
      userRequest: "sales.csv 매출 합계를 analysis.py로 계산해서 실행해",
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(task.status, "completed", task.message);
    assert.match(task.message, /action\.json 초안/);
    const files = await listProjectFiles(summed.id);
    const manifest = JSON.parse(files.find((file) => file.path === "action.json")?.contents ?? "") as ActionManifest;
    assert.equal(manifest.metadata.dataMode, "fixture");
    assert.match(manifest.metadata.fixtureReason ?? "", /다시 실행하지 않습니다/);
    const table = loadFixture(manifest.steps[0] && manifest.steps[0].type === "emit_table" ? manifest.steps[0].fixtureId : "", {});
    assert.equal(table?.rows.some((row) => row[1] === 350), true);
    const execution = await executeAction(manifest, {}, { actorId: "studio", recordUsage: false });
    assert.equal(execution.verified, true, execution.failureReason ?? execution.logs.join("\n"));
    const project = await getProject(summed.id);
    assert.equal(project?.publishedActionId, null);
    await assert.rejects(() => publishProject(summed.id, false), /승인/);
    const published = await publishProject(summed.id, true);
    assert.equal(published.publishedActionId, manifest.id);
    assert.equal((await listActions()).some((action) => action.id === manifest.id), true);

    const again = await draftActionFromFoundation(summed.id);
    assert.equal(again.ok, false);
    assert.match(again.message, /이미/);

    const empty = await createProject("기록 없음");
    await writeJson(path.join(root, "projects", empty.id, "foundation.json"), {
      purpose: "실패",
      commands: ["node check.js"],
      tools: [{ name: "terminal.run", ok: false }],
      terminalLog: "expected 3",
      changedFiles: [],
    });
    const refused = await draftActionFromFoundation(empty.id);
    assert.equal(refused.ok, false);
    assert.equal((await listProjectFiles(empty.id)).some((file) => file.path === "action.json"), false);
    await assert.rejects(() => publishProject(empty.id, true), /action\.json|검증|게시/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio action draft ok");
}

void main();
