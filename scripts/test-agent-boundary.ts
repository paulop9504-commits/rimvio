import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { productUtteranceAsksForStudio, STUDIO_BOUNDARY_MESSAGE } from "../lib/action-platform/agent-boundary";
import { runProductAgent } from "../lib/action-platform/agent";
import { startCodingAgentTask } from "../lib/action-platform/coding-agent";
import { listProjects } from "../lib/action-platform/studio";

assert.equal(productUtteranceAsksForStudio("그림판에 로켓을 그려"), false);
assert.equal(productUtteranceAsksForStudio("코딩 학원 예약해줘"), false);
assert.equal(productUtteranceAsksForStudio("코드 수정해줘"), true);
assert.equal(productUtteranceAsksForStudio("python analysis.py를 수정하고 터미널에서 실행해"), true);

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-boundary-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const run = await runProductAgent("python analysis.py를 수정하고 터미널에서 실행해");
    assert.equal(run.status, "failed");
    assert.equal(run.executionMode, "unsupported");
    assert.equal(run.spineEntered, false);
    assert.equal(run.executions.length, 0);
    assert.equal(run.message, STUDIO_BOUNDARY_MESSAGE);
    assert.equal((await listProjects()).length, 0);
    await assert.rejects(
      () => startCodingAgentTask({ projectId: "prj_x", userRequest: "고쳐", audience: "product" }),
      /메인 에이전트/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("agent boundary ok");
}

void main();