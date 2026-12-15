import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { arithmeticRepair, planAutonomousCoding } from "../lib/action-platform/coding-agent/autonomous";
import { startCodingAgentTask } from "../lib/action-platform/coding-agent/orchestrator";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";

async function main(): Promise<void> {
  assert.equal(planAutonomousCoding("가격 검색 UI 메모만 남겨줘", []), null);
  const repair = arithmeticRepair(
    [
      { path: "add.js", contents: "exports.sum = (a, b) => a - b;\n" },
      {
        path: "check.js",
        contents: 'const { sum } = require("./add");\nif (sum(1, 2) !== 3) { console.error("expected 3"); process.exit(1); }\n',
      },
    ],
    "expected 3",
  );
  assert.deepEqual(repair, { path: "add.js", find: "a - b", replace: "a + b" });

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-autonomous-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const summed = await createProject("합계");
    await writeProjectFile(summed.id, "sales.csv", "월,매출\n3월,100\n4월,250\n");
    const sumTask = await startCodingAgentTask({
      projectId: summed.id,
      userRequest: "sales.csv 매출 합계를 analysis.py로 계산해서 실행해",
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(sumTask.status, "completed", sumTask.message);
    assert.match(sumTask.terminalLog ?? "", /350/);
    const summedFiles = await listProjectFiles(summed.id);
    assert.equal(summedFiles.some((file) => file.path.startsWith("Python/")), false);
    const analysis = summedFiles.find((file) => file.path === "analysis.py");
    assert.match(analysis?.contents ?? "", /csv/);

    const multi = await createProject("여러 파일");
    const multiTask = await startCodingAgentTask({
      projectId: multi.id,
      userRequest: [
        "lib.js와 main.js를 작성하고 실행 `node main.js`",
        "```js lib.js",
        "exports.value = 2;",
        "```",
        "```js main.js",
        'const { value } = require("./lib");',
        "if (value !== 2) process.exit(1);",
        'console.log("built");',
        "```",
      ].join("\n"),
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(multiTask.status, "completed", multiTask.message);
    assert.match(multiTask.terminalLog ?? "", /built/);
    assert.ok(multiTask.createdFiles.includes("lib.js"));
    assert.ok(multiTask.createdFiles.includes("main.js"));

    const broken = await createProject("고치기");
    await writeProjectFile(broken.id, "add.js", "exports.sum = (a, b) => a - b;\n");
    await writeProjectFile(
      broken.id,
      "check.js",
      'const { sum } = require("./add");\nif (sum(1, 2) !== 3) { console.error("AssertionError: expected 3"); process.exit(1); }\nconsole.log("ok");\n',
    );
    const fixed = await startCodingAgentTask({
      projectId: broken.id,
      userRequest: "테스트가 실패하면 고치고 다시 실행해. 실행 `node check.js`",
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(fixed.status, "completed", fixed.message);
    assert.match((await listProjectFiles(broken.id)).find((file) => file.path === "add.js")?.contents ?? "", /a \+ b/);
    assert.equal(fixed.repairAttempts.at(-1)?.result, "fixed");

    const memo = await createProject("메모");
    const noted = await startCodingAgentTask({
      projectId: memo.id,
      userRequest: "가격 검색 UI 메모만 남겨줘",
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(noted.status, "completed");
    assert.ok(noted.createdFiles.includes("NOTES.md"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio autonomous ok");
}

void main();
