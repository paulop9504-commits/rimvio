import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { composeStudioLoopMessages } from "../lib/action-platform/coding-agent/llm-loop";
import { runAgentHarness, type HarnessModelAdapter } from "../lib/action-platform/coding-agent/harness";
import { startCodingAgentTask } from "../lib/action-platform/coding-agent/orchestrator";
import { createEmptyTask } from "../lib/action-platform/coding-agent/task-store";
import { createProject, deleteProjectFile, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";
import {
  STUDIO_USER_RULE_WINS,
  applyStudioUserPatch,
  buildStudioBrief,
  extractStudioRules,
  noteStudioTask,
  readStudioUserPatch,
  redactStudioText,
  refreshStudioContext,
} from "../lib/action-platform/studio-memory";
import { platformRoot, safeSegment } from "../lib/action-platform/store";

const extracted = extractStudioRules([
  { path: "README.md", contents: `스타일: ${"가".repeat(400)}` },
]);
assert.ok(extracted.some((rule) => rule.kind === "style" && rule.source === "detected"));
assert.ok(extracted.every((rule) => rule.text.length <= 240));
assert.equal(redactStudioText("API_KEY=sk-live-secretvalue").includes("sk-live-secretvalue"), false);
assert.match(redactStudioText("PASSWORD=hunter2secret"), /\[redacted\]/);

const ignored = readStudioUserPatch({
  purpose: "매출 도구",
  nextStep: "테스트 추가",
  stack: ["덮어쓰기"],
  memory: { purpose: "전체 대화 원문", revisions: ["원문"] },
  rules: [{ kind: "language", text: "파이썬만 사용합니다" }],
});
assert.equal(ignored?.purpose, "매출 도구");
assert.equal(ignored?.nextStep, "테스트 추가");
assert.equal(ignored?.rules?.length, 1);
assert.equal("stack" in (ignored ?? {}), false);
assert.equal("memory" in (ignored ?? {}), false);

const huge = buildStudioBrief({
  rules: [
    { id: "user-language-1", kind: "language", text: "파이썬만 사용합니다", source: "user" },
    ...Array.from({ length: 40 }, (_, index) => ({
      id: `detected-style-${index}`,
      kind: "style" as const,
      text: "규칙".repeat(80),
      source: "detected" as const,
    })),
  ],
  memory: {
    purpose: "매출 도구",
    stack: [],
    modules: [],
    decisions: [],
    done: [],
    unfinished: [],
    knownErrors: [],
    testCommands: [],
    runCommands: [],
    recentFiles: ["keep.js"],
    currentTask: "",
    nextStep: "테스트 추가",
    revisions: [],
  },
  mismatches: [{ path: "missing.py", note: "기억한 경로가 현재 파일에 없습니다." }],
  conflicts: [
    {
      kind: "language",
      userRuleId: "user-language-1",
      detectedRuleId: "detected-style-0",
      note: STUDIO_USER_RULE_WINS,
    },
  ],
});
assert.ok(huge.length <= 1200);
assert.ok(huge.includes("파이썬만 사용합니다"));
assert.ok(huge.includes("missing.py는 현재 파일이 아닙니다"));
assert.ok(!/현재 파일:[^\n]*missing\.py/.test(huge));

const prompt = composeStudioLoopMessages({
  task: { mode: "normal", projectId: "prj", userRequest: "요청" },
  summary: "files=1",
  files: ["keep.js"],
  brief: huge,
});
const system = prompt.find((message) => message.role === "system");
const user = prompt.find((message) => message.role === "user");
assert.match(system && system.role === "system" ? system.content : "", /파이썬만 사용합니다/);
assert.match(user && user.role === "user" ? user.content : "", /파이썬만 사용합니다/);

function contextPath(projectId: string): string {
  return path.join(platformRoot(), "projects", safeSegment(projectId), "studio-context.json");
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-memory-"));
  const previous = process.env.ACTION_PLATFORM_ROOT;
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("매출");
    await writeProjectFile(
      project.id,
      "package.json",
      JSON.stringify({
        name: "demo",
        scripts: { test: "node test.js", start: "node index.js" },
        dependencies: { zod: "1.0.0" },
        devDependencies: { typescript: "5.0.0" },
      }),
    );
    await writeProjectFile(
      project.id,
      "README.md",
      [
        "매출 합계 도구",
        "언어: JavaScript",
        "스타일: 세미콜론을 씁니다",
        "이름: camelCase",
        "구조: src 아래에 둡니다",
        "보안: API_KEY=sk-live-secretvalue",
        "금지: -----BEGIN PRIVATE KEY-----",
        "SECRETKEYMATERIAL",
        "-----END PRIVATE KEY-----",
      ].join("\n"),
    );
    await writeProjectFile(project.id, "guide.md", "실행: npm start\n테스트: node test.js\n결정: 샘플 데이터만 사용합니다\n");
    await writeProjectFile(
      project.id,
      "action.json",
      JSON.stringify({
        name: "합계",
        description: "매출을 더합니다",
        runtimeRequirements: { adapter: "node", network: false },
      }),
    );
    await writeProjectFile(project.id, "src/index.ts", "export const amount = 1;\n");

    const detected = await refreshStudioContext(project.id);
    assert.equal((await listProjectFiles(project.id)).some((file) => file.path.includes("studio-context")), false);
    assert.ok(detected.rules.some((rule) => rule.source === "detected" && rule.kind === "language" && rule.text.includes("TypeScript")));
    assert.ok(detected.rules.some((rule) => rule.source === "detected" && rule.kind === "language" && rule.text.includes("JavaScript")));
    assert.ok(detected.rules.some((rule) => rule.kind === "dependency" && rule.text.includes("zod")));
    assert.ok(detected.rules.some((rule) => rule.kind === "style" && rule.text.includes("세미콜론")));
    assert.ok(detected.rules.some((rule) => rule.kind === "naming" && rule.text.includes("camelCase")));
    assert.ok(detected.rules.some((rule) => rule.kind === "structure" && rule.text.includes("src 아래")));
    assert.ok(detected.rules.some((rule) => rule.kind === "test" && rule.text.includes("npm run test")));
    assert.ok(detected.rules.some((rule) => rule.kind === "test" && rule.text.includes("node test.js")));
    assert.ok(detected.rules.some((rule) => rule.kind === "run" && rule.text.includes("npm start")));
    assert.ok(detected.rules.some((rule) => rule.kind === "api" && rule.text.includes("합계")));
    assert.ok(detected.memory.decisions.some((item) => item.includes("샘플 데이터만")));
    assert.equal(detected.memory.purpose, "매출 합계 도구");
    assert.ok(detected.brief.length <= 1200);
    assert.equal(detected.rules.every((rule) => rule.text.length <= 240), true);

    const patched = await applyStudioUserPatch(project.id, {
      purpose: "매출 도구",
      nextStep: "테스트 추가",
      rules: [
        { kind: "language", text: "파이썬만 사용합니다" },
        { kind: "security", text: "PASSWORD=hunter2secret" },
        { kind: "nope", text: "무시됩니다" },
      ],
    });
    const kept = await refreshStudioContext(project.id);
    const userLanguage = kept.rules.filter((rule) => rule.source === "user" && rule.kind === "language");
    assert.equal(userLanguage.length, 1);
    assert.equal(userLanguage[0]?.text, "파이썬만 사용합니다");
    const detectedLanguage = kept.rules.filter((rule) => rule.source === "detected" && rule.kind === "language");
    assert.ok(detectedLanguage.length >= 1);
    assert.ok(detectedLanguage.every((rule) => rule.text !== "파이썬만 사용합니다"));
    assert.ok(kept.conflicts.length >= 1);
    assert.ok(kept.conflicts.every((conflict) => conflict.note === STUDIO_USER_RULE_WINS));
    assert.ok(kept.brief.includes("파이썬만 사용합니다"));
    assert.ok(kept.brief.includes(STUDIO_USER_RULE_WINS));
    assert.equal(kept.memory.purpose, "매출 도구");
    assert.equal(kept.memory.nextStep, "테스트 추가");
    assert.ok(kept.memory.stack.includes("TypeScript") || kept.memory.stack.includes("Node"));
    assert.equal(kept.rules.some((rule) => rule.text.includes("무시됩니다")), false);
    assert.equal(patched.rules.some((rule) => rule.source === "user" && rule.kind === "security" && rule.text.includes("hunter2secret")), false);
    const saved = await readFile(contextPath(project.id), "utf8");
    assert.equal(saved.includes("sk-live-secretvalue"), false);
    assert.equal(saved.includes("SECRETKEYMATERIAL"), false);
    assert.equal(saved.includes("hunter2secret"), false);
    assert.match(saved, /\[redacted\]/);

    const other = await createProject("다른");
    await writeProjectFile(other.id, "README.md", "언어: Go만 사용\n");
    const otherView = await applyStudioUserPatch(other.id, {
      purpose: "다른 프로젝트 목적",
      rules: [{ kind: "naming", text: "snake_case만 사용" }],
    });
    const mine = await refreshStudioContext(project.id);
    assert.equal(mine.memory.purpose, "매출 도구");
    assert.equal(mine.rules.some((rule) => rule.text.includes("snake_case")), false);
    assert.equal(otherView.rules.some((rule) => rule.text.includes("파이썬만")), false);
    assert.equal(otherView.memory.purpose, "다른 프로젝트 목적");
    assert.notEqual(contextPath(project.id), contextPath(other.id));

    await writeProjectFile(project.id, "keep.js", "console.log(1)\n");
    await writeProjectFile(project.id, "missing.py", "print(1)\n");
    await noteStudioTask(project.id, {
      purpose: "TOKEN=tokensecretvalue 원문 대화는 저장하지 않습니다",
      changedFiles: ["keep.js", "missing.py"],
      status: "failed",
      error: "TOKEN=tokensecretvalue\nsecond line should not be stored",
    });
    await deleteProjectFile(project.id, "missing.py");
    const stale = await refreshStudioContext(project.id);
    assert.ok(stale.mismatches.some((item) => item.path === "missing.py"));
    assert.equal(stale.memory.recentFiles.includes("missing.py"), false);
    assert.ok(stale.memory.recentFiles.includes("keep.js"));
    assert.equal(/현재 파일:[^\n]*missing\.py/.test(stale.brief), false);
    assert.match(stale.brief, /missing\.py는 현재 파일이 아닙니다/);
    assert.ok(stale.brief.includes("파이썬만 사용합니다"));
    assert.ok(stale.memory.currentTask.length <= 160);
    assert.equal(stale.memory.currentTask.includes("tokensecretvalue"), false);
    assert.equal(stale.memory.revisions.some((item) => item.summary.includes("원문 대화는 저장하지 않습니다")), false);
    assert.equal(stale.memory.revisions.some((item) => item.summary.includes("second line")), false);
    assert.equal(stale.memory.knownErrors.some((item) => item.includes("second line")), false);
    assert.equal(JSON.stringify(stale).includes("tokensecretvalue"), false);
    const again = await refreshStudioContext(project.id);
    assert.ok(again.mismatches.some((item) => item.path === "missing.py"));
    assert.equal(again.memory.recentFiles.includes("missing.py"), false);
    assert.equal(again.memory.purpose, "매출 도구");

    const taskRecord = await createEmptyTask({ projectId: project.id, userRequest: "규칙 확인", mode: "normal" });
    let sawSystem = "";
    let sawUser = "";
    const adapter: HarnessModelAdapter = {
      id: "memory-test",
      supportsTools: true,
      async complete({ messages }) {
        const systemMessage = messages.find((message) => message.role === "system");
        const userMessage = messages.find((message) => message.role === "user");
        sawSystem = systemMessage && systemMessage.role === "system" ? systemMessage.content : "";
        sawUser = userMessage && userMessage.role === "user" ? userMessage.content : "";
        return { content: "규칙을 확인했습니다.", toolCalls: [], finishReason: "stop" };
      },
    };
    const harnessResult = await runAgentHarness(taskRecord, { adapter, maxRounds: 2 });
    assert.equal(harnessResult.phase, "completed", harnessResult.message);
    assert.match(sawSystem, /파이썬만 사용합니다/);
    assert.match(sawUser, /파이썬만 사용합니다/);

    const task = await startCodingAgentTask({
      projectId: project.id,
      userRequest: "가격 검색 UI 메모만 남겨줘",
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(task.status, "completed", task.message);
    assert.ok(task.observations.some((line) => line.includes("파이썬만 사용합니다")));
    const after = await refreshStudioContext(project.id);
    assert.equal(after.memory.purpose, "매출 도구");
    assert.ok(after.memory.currentTask.includes("가격 검색"));
    assert.ok(after.memory.revisions.some((item) => item.summary.includes("NOTES.md")));
    assert.equal(after.memory.revisions.some((item) => item.summary.includes("메모만 남겨줘")), false);
    assert.ok(after.memory.revisions.length <= 8);
    assert.equal(after.rules.some((rule) => rule.source === "user" && rule.text === "파이썬만 사용합니다"), true);

    for (let index = 0; index < 9; index += 1) {
      await noteStudioTask(other.id, { purpose: `단계 ${index}`, changedFiles: [], status: "completed" });
    }
    const capped = await refreshStudioContext(other.id);
    assert.equal(capped.memory.revisions.length, 8);
    assert.equal(capped.memory.purpose, "다른 프로젝트 목적");
    assert.equal(capped.rules.some((rule) => rule.text.includes("파이썬만")), false);

    const finalSaved = await readFile(contextPath(project.id), "utf8");
    assert.equal(finalSaved.includes("sk-live-secretvalue"), false);
    assert.equal(finalSaved.includes("SECRETKEYMATERIAL"), false);
    assert.equal(finalSaved.includes("hunter2secret"), false);
    assert.equal(finalSaved.includes("tokensecretvalue"), false);
    await assert.rejects(() => noteStudioTask("missing-project", { purpose: "없음", changedFiles: [], status: "failed" }));
  } finally {
    if (previous === undefined) delete process.env.ACTION_PLATFORM_ROOT;
    else process.env.ACTION_PLATFORM_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio memory ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
