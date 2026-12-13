/**
 * Hub extensibility E2E — prove a NEW Action can be discovered/composed/executed
 * without Agent Core Action-id hardcoding.
 *
 * Track 1: Studio Release Package → Hub publish → Runtime auto-install (allowlisted interpreter).
 * Manifest alone still does not invent code; handler.json selects a Hub interpreter.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { composeActionPlan } from "../lib/action-platform/composer";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { guidelineIssues } from "../lib/action-platform/guideline";
import {
  getExecutableAction,
  setActionDeployment,
} from "../lib/action-platform/registry";
import { publishReleasePackage } from "../lib/action-platform/release-package";
import {
  readEvidence,
  readRuntimeDispatchCount,
  resetRuntimeDispatchCount,
} from "../lib/action-platform/runtime";
import {
  clearActionHandlers,
  getActionHandler,
  unregisterActionHandler,
} from "../lib/action-platform/runtime-handlers";
import type { ActionManifest, ReleasePackage } from "../lib/action-platform/types";
import { validateActionManifest } from "../lib/action-platform/validate";

const ACTION_ID = "utility.text-analysis";
const SAMPLE =
  "Rimvio는 Hub에 Action을 등록한다. Agent는 Registry만 본다. Runtime이 실행한다.";
const UTTERANCE = `다음 텍스트의 글자 수와 단어 수, 문장 수를 분석해서 결과를 알려줘. ${SAMPLE}`;

const CORE_FILES = [
  "lib/action-platform/agent.ts",
  "lib/action-platform/discovery.ts",
  "lib/action-platform/composer.ts",
] as const;

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function analyzeText(text: string): { charCount: number; wordCount: number; sentenceCount: number } {
  const charCount = [...text].length;
  const trimmed = text.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;
  const sentenceCount = trimmed
    .split(/[.!?。！？]+/u)
    .map((part) => part.trim())
    .filter(Boolean).length;
  return { charCount, wordCount, sentenceCount };
}

function buildManifest(): ActionManifest {
  return {
    id: ACTION_ID,
    name: "텍스트 통계 분석",
    version: "1.0.0",
    description:
      "입력 텍스트의 글자 수, 단어 수, 문장 수를 분석해 통계 결과를 반환합니다. 샘플·로컬 계산이며 외부 NLP API가 아닙니다.",
    category: "utility",
    intent: "text_stats_analysis",
    tags: ["utility", "text", "stats", "analysis", "fixture"],
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", description: "분석할 텍스트" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["text", "charCount", "wordCount", "sentenceCount", "accepted"],
      properties: {
        text: { type: "string" },
        charCount: { type: "number" },
        wordCount: { type: "number" },
        sentenceCount: { type: "number" },
        accepted: { type: "boolean" },
      },
    },
    preconditions: ["text 입력"],
    steps: [{ id: "analyze", type: "invoke_registered" }],
    effects: ["text analysis", "글자 수", "단어 수", "문장 수"],
    permissions: [{ id: "local-compute", label: "로컬 텍스트 분석", scope: "compute.local", risk: "low" }],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema", "data_mode"] },
    dependencies: [],
    metadata: {
      creatorId: "extensibility-e2e",
      dataMode: "fixture",
      fixtureReason: "deterministic local string stats — not live NLP",
      testInput: { text: SAMPLE },
      minRows: 0,
      discoverySynonyms: ["글자 수", "단어 수", "문장 수", "텍스트 분석"],
    },
  };
}

async function assertCoreHasNoActionId(): Promise<Record<(typeof CORE_FILES)[number], string>> {
  const hashes: Record<string, string> = {};
  for (const rel of CORE_FILES) {
    const source = await readFile(path.join(process.cwd(), rel), "utf8");
    assert.ok(!source.includes(ACTION_ID), `${rel} must not hardcode ${ACTION_ID}`);
    assert.ok(!source.includes("text-analysis"), `${rel} must not hardcode text-analysis`);
    hashes[rel] = sha256(source);
  }
  return hashes as Record<(typeof CORE_FILES)[number], string>;
}

async function assertCoreUnchanged(before: Record<(typeof CORE_FILES)[number], string>): Promise<void> {
  for (const rel of CORE_FILES) {
    const source = await readFile(path.join(process.cwd(), rel), "utf8");
    assert.equal(sha256(source), before[rel], `${rel} changed during extensibility E2E`);
  }
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-hub-ext-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  clearActionHandlers();

  try {
    const coreHashes = await assertCoreHasNoActionId();

    const manifest = buildManifest();
    const validated = validateActionManifest(manifest);
    assert.equal(validated.ok, true, validated.ok ? "" : validated.errors.join(", "));
    assert.equal(guidelineIssues(manifest).length, 0);

    const release: ReleasePackage = {
      id: "rel_extensibility_e2e",
      projectId: "prj_extensibility_e2e",
      actionId: ACTION_ID,
      version: "1.0.0",
      createdAt: new Date().toISOString(),
      verified: true,
      files: ["action.json", "handler.json"],
      guideline: "pass",
      executionId: "exec_extensibility_e2e",
      readyToPublish: true,
    };

    // Release Package publish installs Runtime handler (no manual registerActionHandler)
    await publishReleasePackage({
      manifest,
      release,
      bundleFiles: [
        { path: "action.json", contents: JSON.stringify(manifest, null, 2) },
        {
          path: "handler.json",
          contents: JSON.stringify({ specVersion: "1", interpreter: "text_stats_v1" }),
        },
      ],
    });
    assert.ok(await getExecutableAction(ACTION_ID));
    assert.ok(getActionHandler(ACTION_ID), "Runtime handler must be auto-installed from Release Package");

    // Discovery (no Agent Core Action id)
    const hits = await discoverHubActions(UTTERANCE);
    assert.ok(hits[0], "discovery returned no hits");
    assert.equal(hits[0]!.action.id, ACTION_ID);

    // Composition (generic pipeline)
    const plan = composeActionPlan(hits);
    assert.equal(plan.nodes[0]?.actionId, ACTION_ID);
    assert.ok(plan.notes.some((note) => /Hub Registry Manifest|Studio/.test(note)));

    // full Agent → Runtime → Verify → Evidence
    resetRuntimeDispatchCount();
    const expected = analyzeText(UTTERANCE);
    const run = await runProductAgent(UTTERANCE);
    assert.equal(run.status, "succeeded", run.message);
    assert.equal(run.plan[0]?.actionId, ACTION_ID);
    assert.equal(run.executions[0]?.verified, true);
    assert.equal(run.executions[0]?.output.charCount, expected.charCount);
    assert.equal(run.executions[0]?.output.wordCount, expected.wordCount);
    assert.equal(run.executions[0]?.output.sentenceCount, expected.sentenceCount);
    assert.equal(run.executions[0]?.output.accepted, true);
    assert.ok(run.evidenceIds[0]);
    assert.equal(readRuntimeDispatchCount(), 1);
    const evidence = await readEvidence(run.evidenceIds[0]!);
    assert.equal(evidence?.actionId, ACTION_ID);
    assert.equal(evidence?.actionVersion, "1.0.0");
    assert.equal(evidence?.verified, true);
    assert.equal(evidence?.output.charCount, expected.charCount);

    // Unpublish / disable → Runtime 0 + handler removed
    await setActionDeployment(ACTION_ID, "disabled");
    assert.equal(getActionHandler(ACTION_ID), null);
    resetRuntimeDispatchCount();
    const disabled = await runProductAgent(UTTERANCE);
    assert.equal(disabled.status, "failed");
    assert.equal(disabled.executions.length, 0);
    assert.equal(readRuntimeDispatchCount(), 0);
    assert.match(disabled.message, /비활성화|삭제|없습니다/);

    // Republish re-installs handler from package (no Agent Core changes)
    await setActionDeployment(ACTION_ID, "published");
    assert.ok(getActionHandler(ACTION_ID), "republish must reinstall handler from package");
    resetRuntimeDispatchCount();
    const again = await runProductAgent(UTTERANCE);
    assert.equal(again.status, "succeeded", again.message);
    assert.equal(again.plan[0]?.actionId, ACTION_ID);
    assert.equal(readRuntimeDispatchCount(), 1);

    await assertCoreUnchanged(coreHashes);
    await assertCoreHasNoActionId();

    console.log("test-hub-extensibility-e2e: ok");
    console.log(
      JSON.stringify(
        {
          actionId: ACTION_ID,
          discovery: hits[0]!.action.id,
          composition: plan.nodes.map((node) => node.actionId),
          runtimeDispatchesPublished: 1,
          runtimeDispatchesDisabled: 0,
          verified: true,
          evidenceId: run.evidenceIds[0],
          agentCoreHardcodedActionId: false,
          releasePackageAutoInstall: true,
          interpreter: "text_stats_v1",
        },
        null,
        2,
      ),
    );
  } finally {
    unregisterActionHandler(ACTION_ID);
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
  }
}

void main();
