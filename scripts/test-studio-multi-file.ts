import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { proposeEdits } from "../lib/action-platform/coding-agent/edit-proposal";
import {
  integrateMultiFile,
  linkProblems,
  multiFileApplyHooks,
  planMultiFileDevelopment,
  reviewDependencyChange,
  syntaxDiagnostics,
  type MultiFileEvidence,
} from "../lib/action-platform/coding-agent/multi-file";
import { startCodingAgentTask } from "../lib/action-platform/coding-agent/orchestrator";
import { listEvents } from "../lib/action-platform/coding-agent/task-store";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";

const REQUEST = [
  "Quote 타입에 선택 필드 taxRate를 추가한다.",
  "새 모듈 src/tax.js 의 함수 taxOf로 amount에 세율을 곱한다.",
  "연결: quoteTotal, formatQuote",
  "taxRate가 0.25이면 125",
  "실행 `node src/quote.test.js`",
].join("\n");

const types = `/** Quote is the price before tax. */

/**
 * @typedef {Object} Quote
 * @property {number} amount
 */
`;

const format = `/**
 * @param {import("./types").Quote} quote
 */
function formatQuote(quote) {
  return String(quote.amount);
}

module.exports = { formatQuote };
`;

const quote = `const { formatQuote } = require("./format");

function quoteTotal(quote) {
  return quote.amount;
}

function renderQuote(quote) {
  return formatQuote(quote);
}

module.exports = { quoteTotal, renderQuote };
`;

const testSource = `const { quoteTotal, renderQuote } = require("./quote");

if (quoteTotal({ amount: 100 }) !== 100) {
  console.error("expected 100");
  process.exit(1);
}

if (renderQuote({ amount: 100 }) !== "100") {
  console.error("expected render");
  process.exit(1);
}

console.log("ok");
`;

const pkg = `${JSON.stringify({ name: "quote-desk", version: "1.0.0", private: true, dependencies: {} }, null, 2)}\n`;
const lock = `${JSON.stringify({ name: "quote-desk", lockfileVersion: 3, packages: {} }, null, 2)}\n`;

const sources = [
  { path: "src/types.js", contents: types },
  { path: "src/format.js", contents: format },
  { path: "src/quote.js", contents: quote },
  { path: "src/quote.test.js", contents: testSource },
  { path: "package.json", contents: pkg },
  { path: "package-lock.json", contents: lock },
];

function evidenceOf(value: Record<string, unknown> | null): MultiFileEvidence {
  const multi = value?.multiFile as MultiFileEvidence | undefined;
  assert.ok(multi, "multi-file evidence missing");
  return multi;
}

async function seed(projectId: string, extra: Array<{ path: string; contents: string }> = []): Promise<void> {
  for (const file of [...sources, ...extra]) await writeProjectFile(projectId, file.path, file.contents);
}

async function main(): Promise<void> {
  assert.equal(planMultiFileDevelopment("가격 검색 UI 메모만 남겨줘", []), null);

  const planned = planMultiFileDevelopment(REQUEST, sources);
  assert.equal(planned?.ok, true);
  if (!planned?.ok) return;
  const changed = new Set(planned.plan.groups.map((group) => group.path));
  assert.ok(changed.size >= 3);
  assert.ok(planned.plan.groups.some((group) => group.created && group.path === "src/tax.js"));
  for (const group of planned.plan.groups) {
    if (group.created) continue;
    assert.ok(group.hunk);
    assert.ok(group.hunk.find.length < group.base.length, `${group.path} hunk replaced the whole file`);
    assert.equal(group.base.includes(group.hunk.find), true);
  }
  const quoteGroup = planned.plan.groups.find((group) => group.path === "src/quote.js");
  assert.match(quoteGroup?.next ?? "", /require\("\.\/tax"\)/);
  assert.match(quoteGroup?.next ?? "", /return formatQuote\(quote\)/);
  assert.equal(planned.plan.dependency.approvalRequired, false);
  assert.equal(planned.plan.dependency.lockfileChanged, false);
  const integrated = integrateMultiFile(new Map(sources.map((file) => [file.path, file.contents])), planned.plan.groups);
  assert.equal(integrated.conflict, null);
  const integratedFiles = [...integrated.files].map(([filePath, contents]) => ({ path: filePath, contents }));
  assert.deepEqual(linkProblems(integratedFiles, planned.plan), []);
  assert.deepEqual(syntaxDiagnostics(integratedFiles.filter((file) => planned.plan.targets.includes(file.path))), []);

  const tsFiles = [
    { path: "src/types.ts", contents: "export type Quote = {\n  amount: number;\n};\n" },
    {
      path: "src/quote.ts",
      contents: 'import type { Quote } from "./types";\n\nexport function quoteTotal(quote: Quote): number {\n  return quote.amount;\n}\n',
    },
    {
      path: "src/format.ts",
      contents: 'import type { Quote } from "./types";\n\nexport function formatQuote(quote: Quote): string {\n  return String(quote.amount);\n}\n',
    },
  ];
  const tsPlan = planMultiFileDevelopment(REQUEST.replaceAll("src/tax.js", "src/tax.ts").replace("src/quote.test.js", "src/quote.test.ts"), tsFiles);
  assert.equal(tsPlan?.ok, true);
  if (tsPlan?.ok) {
    assert.ok(tsPlan.plan.groups.some((group) => group.path === "src/tax.ts" && group.created));
    const typed = tsPlan.plan.groups.find((group) => group.path === "src/types.ts");
    assert.match(typed?.next ?? "", /taxRate\?: number/);
    assert.match(typed?.hunk?.find ?? "", /amount/);
    assert.notEqual(typed?.hunk?.find, typed?.base);
    const tsIntegrated = integrateMultiFile(new Map(tsFiles.map((file) => [file.path, file.contents])), tsPlan.plan.groups);
    const tsNext = [...tsIntegrated.files].map(([filePath, contents]) => ({ path: filePath, contents }));
    assert.deepEqual(linkProblems(tsNext, tsPlan.plan), []);
    assert.deepEqual(syntaxDiagnostics(tsNext.filter((file) => /\.ts$/.test(file.path))), []);
  }

  const reusedFiles = [
    ...sources,
    {
      path: "src/tax.js",
      contents: 'function taxOf(quote) {\n  const rate = quote.taxRate ?? 0;\n  return quote.amount * rate;\n}\nmodule.exports = { taxOf };\n',
    },
  ];
  const reused = planMultiFileDevelopment(REQUEST, reusedFiles);
  assert.equal(reused?.ok, true);
  if (reused?.ok) {
    assert.equal(reused.plan.groups.some((group) => group.created), false);
    const next = integrateMultiFile(new Map(reusedFiles.map((file) => [file.path, file.contents])), reused.plan.groups);
    const tax = next.files.get("src/tax.js") ?? "";
    assert.equal(tax.match(/function taxOf/g)?.length, 1);
  }

  const quoted = sources.map((file) => ({ ...file, contents: file.contents.replaceAll('"', "'") }));
  const styled = planMultiFileDevelopment(REQUEST, quoted);
  assert.equal(styled?.ok, true);
  if (styled?.ok) assert.match(styled.plan.groups.find((group) => group.path === "src/tax.js")?.next ?? "", /import\('\.\/types'\)/);

  const aligned = planMultiFileDevelopment(REQUEST.replace("src/tax.js", "src/tax.ts"), sources);
  assert.equal(aligned?.ok, true);
  if (aligned?.ok) assert.ok(aligned.plan.groups.some((group) => group.created && group.path === "src/tax.js"));

  const refused = planMultiFileDevelopment(`${REQUEST}\n패키지 left-pad`, sources);
  assert.equal(refused?.ok, false);
  if (refused && !refused.ok) assert.match(refused.message, /left-pad/);

  const dependency = reviewDependencyChange(sources, [
    ...sources.filter((file) => file.path !== "package-lock.json"),
    { path: "src/extra.js", contents: 'const leftPad = require("left-pad");\nmodule.exports = { leftPad };\n' },
    { path: "package-lock.json", contents: `${lock}\n` },
  ]);
  assert.deepEqual(dependency.newPackages, ["left-pad"]);
  assert.equal(dependency.approvalRequired, true);
  assert.equal(dependency.lockfileChanged, true);

  const proposals = proposeEdits({ instruction: REQUEST, files: sources });
  assert.equal(proposals.ok, true);
  if (proposals.ok) {
    assert.ok(proposals.proposals.length >= 3);
    const proposedQuote = proposals.proposals.find((item) => item.path === "src/quote.js");
    assert.equal(proposedQuote?.base, quote);
    assert.equal(proposedQuote?.created, false);
    assert.equal(proposals.proposals.find((item) => item.path === "src/tax.js")?.created, true);
  }

  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-multi-file-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("견적");
    await seed(project.id);
    const task = await startCodingAgentTask({
      projectId: project.id,
      userRequest: REQUEST,
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(task.status, "completed", task.message);
    const evidence = evidenceOf(task.verificationResults);
    assert.equal(evidence.testPassed, true);
    assert.equal(evidence.partial, null);
    assert.deepEqual(evidence.links, []);
    assert.deepEqual(evidence.syntax, []);
    assert.equal(evidence.dependency.approvalRequired, false);
    assert.equal(evidence.dependency.lockfileChanged, false);
    assert.deepEqual(
      evidence.stages.map((stage) => stage.id),
      [
        "requirements",
        "context",
        "targets",
        "plan",
        "analyze",
        "implement",
        "links",
        "types",
        "test",
        "repair",
        "diff",
        "report",
      ],
    );
    assert.equal(evidence.stages.find((stage) => stage.id === "repair")?.status, "skipped");
    assert.ok(evidence.stages.filter((stage) => stage.id !== "repair").every((stage) => stage.status === "done"));
    const touched = new Set([...task.createdFiles, ...task.modifiedFiles]);
    assert.ok(touched.size >= 3, [...touched].join(","));
    assert.ok(task.createdFiles.includes("src/tax.js"));
    assert.ok(evidence.diskDiffs.length >= 3);
    assert.ok(evidence.attemptedDiffs.every((diff) => diff.added > 0));
    assert.ok(task.checkpoints.length >= 1);
    const files = await listProjectFiles(project.id);
    const read = (filePath: string) => files.find((file) => file.path === filePath)?.contents ?? "";
    assert.match(read("src/types.js"), /price before tax/);
    assert.match(read("src/types.js"), /\[taxRate\]/);
    assert.match(read("src/tax.js"), /function taxOf/);
    assert.match(read("src/tax.js"), /module\.exports = \{ taxOf \};/);
    assert.equal(read("src/tax.js").match(/function taxOf/g)?.length, 1);
    assert.match(read("src/quote.js"), /require\("\.\/tax"\)/);
    assert.match(read("src/quote.js"), /quote\.amount \+ taxOf\(quote\)/);
    assert.match(read("src/quote.js"), /return formatQuote\(quote\)/);
    assert.match(read("src/format.js"), /require\("\.\/tax"\)/);
    assert.match(read("src/format.js"), /String\(quote\.amount \+ taxOf\(quote\)\)/);
    assert.match(read("src/quote.test.js"), /quoteTotal\(\{ amount: 100 \}\) !== 100/);
    assert.match(read("src/quote.test.js"), /taxRate: 0\.25/);
    assert.match(read("src/quote.test.js"), /!== 125/);
    assert.equal(read("package.json"), pkg);
    assert.equal(read("package-lock.json"), lock);
    const checks = task.toolCalls.filter((call) => String(call.input.command ?? "").startsWith("node --check"));
    assert.ok(checks.length >= 3);
    assert.ok(checks.every((call) => call.ok));
    const ran = task.toolCalls.find((call) => call.input.command === "node src/quote.test.js");
    assert.equal(ran?.ok, true);
    assert.match(String(ran?.output.stdout ?? task.terminalLog ?? ""), /ok/);
    assert.equal(task.toolCalls.some((call) => String(call.input.command ?? "").includes("npm")), false);
    assert.ok(task.toolCalls.some((call) => call.name === "code.plan_multi_file" && call.ok));
    assert.ok(task.toolCalls.some((call) => call.name === "file.patch"));
    assert.ok(task.toolCalls.some((call) => call.name === "file.create"));
    assert.ok(task.toolCalls.some((call) => call.name === "code.inspect_diff" && call.ok));
    const events = await listEvents(task.id);
    assert.ok(events.some((event) => event.type === "checkpoint"));
    assert.ok(events.some((event) => event.type === "file_written"));

    const again = await startCodingAgentTask({
      projectId: project.id,
      userRequest: REQUEST,
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(again.status, "failed", again.message);
    assert.match(again.message, /바꿀 부분이 없습니다/);
    const afterAgain = await listProjectFiles(project.id);
    assert.equal(afterAgain.find((file) => file.path === "src/tax.js")?.contents.match(/function taxOf/g)?.length, 1);

    const blocked = await createProject("패키지");
    await seed(blocked.id);
    const blockedTask = await startCodingAgentTask({
      projectId: blocked.id,
      userRequest: `${REQUEST}\n패키지 left-pad`,
      mode: "normal",
      forceDeterministic: true,
    });
    assert.equal(blockedTask.status, "failed", blockedTask.message);
    assert.match(blockedTask.message, /승인/);
    const blockedFiles = await listProjectFiles(blocked.id);
    assert.equal(blockedFiles.some((file) => file.path === "src/tax.js"), false);
    assert.equal(blockedFiles.find((file) => file.path === "package.json")?.contents, pkg);
    assert.equal(blockedFiles.find((file) => file.path === "package-lock.json")?.contents, lock);
    assert.equal(blockedFiles.find((file) => file.path === "src/quote.js")?.contents, quote);

    const conflicted = await createProject("충돌");
    await seed(conflicted.id);
    multiFileApplyHooks.beforePath = async (filePath) => {
      if (filePath !== "src/format.js") return;
      const current = (await listProjectFiles(conflicted.id)).find((file) => file.path === filePath);
      await writeProjectFile(conflicted.id, filePath, `${current?.contents ?? ""}\n// user edit\n`);
    };
    const conflictTask = await startCodingAgentTask({
      projectId: conflicted.id,
      userRequest: REQUEST,
      mode: "normal",
      forceDeterministic: true,
    });
    const conflictEvidence = evidenceOf(conflictTask.verificationResults);
    assert.equal(conflictTask.status, "failed", conflictTask.message);
    assert.match(conflictTask.message, /되돌렸습니다/);
    assert.equal(conflictEvidence.partial?.restored, true);
    assert.ok((conflictEvidence.partial?.applied.length ?? 0) >= 3);
    assert.equal(conflictEvidence.partial?.path, "src/format.js");
    const restored = await listProjectFiles(conflicted.id);
    const restoredRead = (filePath: string) => restored.find((file) => file.path === filePath)?.contents;
    assert.equal(restored.some((file) => file.path === "src/tax.js"), false);
    assert.equal(restoredRead("src/types.js"), types);
    assert.equal(restoredRead("src/quote.js"), quote);
    assert.match(restoredRead("src/format.js") ?? "", /\/\/ user edit/);
    assert.match(restoredRead("src/format.js") ?? "", /return String\(quote\.amount\)/);
    assert.equal(restoredRead("package-lock.json"), lock);
    assert.ok(conflictTask.checkpoints.length >= 1);
    assert.deepEqual(
      conflictEvidence.diskDiffs.map((diff) => diff.path),
      ["src/format.js"],
    );

    console.log(
      JSON.stringify(
        {
          status: task.status,
          files: [...touched],
          command: evidence.command,
          testPassed: evidence.testPassed,
          syntax: evidence.syntax,
          links: evidence.links,
          dependency: evidence.dependency,
          diffs: evidence.diskDiffs,
          stages: evidence.stages.map((stage) => `${stage.id}:${stage.status}`),
          conflict: {
            restored: conflictEvidence.partial?.restored,
            applied: conflictEvidence.partial?.applied,
            kept: "src/format.js",
          },
        },
        null,
        2,
      ),
    );
  } finally {
    multiFileApplyHooks.beforePath = undefined;
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio multi-file ok");
}

void main();
