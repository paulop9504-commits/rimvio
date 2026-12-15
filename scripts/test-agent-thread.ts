import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { composeProductContinuation, loadAgentThread, runProductAgentTurn } from "../lib/action-platform/agent-thread";
import { writeJson } from "../lib/action-platform/store";

assert.equal(composeProductContinuation("빨간색으로", null).continued, false);
assert.equal(
  composeProductContinuation("빨간색으로", "그림판에 로켓 그려줘").utterance,
  "그림판에 로켓 그려줘 빨간색으로",
);
assert.equal(composeProductContinuation("그림판에 자동차 그려줘", "그림판에 로켓 그려줘").continued, false);
assert.equal(composeProductContinuation("이어서 크게", "주가 보고서 만들어줘").continued, true);

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-agent-thread-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const first = await runProductAgentTurn({
      utterance: "그림판에 로켓 그려줘",
      options: { dryRun: true },
    });
    const second = await runProductAgentTurn({
      utterance: "빨간색으로",
      threadId: first.thread.id,
      options: { dryRun: true },
    });
    assert.equal(second.continued, true);
    assert.match(second.run.utterance, /그림판에 로켓 그려줘 빨간색으로/);
    assert.equal(second.thread.turns.length, 2);
    const repeated = await runProductAgentTurn({
      utterance: "빨간색으로",
      threadId: first.thread.id,
      repeatLast: true,
      options: { dryRun: true },
    });
    assert.equal(repeated.run.utterance, "그림판에 로켓 그려줘 빨간색으로");
    assert.doesNotMatch(repeated.run.utterance, /빨간색으로 빨간색으로/);
    const third = await runProductAgentTurn({
      utterance: "그림판에 자동차 그려줘",
      threadId: first.thread.id,
      options: { dryRun: true },
    });
    assert.equal(third.continued, false);
    assert.equal(third.run.utterance, "그림판에 자동차 그려줘");

    const saved = await loadAgentThread(first.thread.id);
    assert.ok(saved);
    for (const turn of saved.turns) turn.artifact = null;
    saved.turns[0]!.artifact = {
      executionId: "exe_rocket",
      fileName: "rocket.svg",
      href: "/api/platform/executions/exe_rocket/artifact",
    };
    await writeJson(path.join(root, "agent-threads", `${saved.id}.json`), saved);
    const shown = await runProductAgentTurn({
      utterance: "그 결과 보여줘",
      threadId: saved.id,
      options: { dryRun: true },
    });
    assert.equal(shown.follow, "show");
    assert.equal(shown.run.artifacts[0]?.fileName, "rocket.svg");
    assert.equal(shown.run.message, "이전 결과를 다시 열었습니다.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("agent thread ok");
}

void main();