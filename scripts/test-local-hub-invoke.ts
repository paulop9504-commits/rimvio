/**
 * Local Hub ↔ invoke_registered — Desktop/local-first path.
 * Publish Release Package to Local Hub → Discovery → Agent → Runtime (no Cloud Registry publish).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { discoverHubActions } from "../lib/action-platform/discovery";
import {
  getLocalHubEntry,
  publishLocalHubReleasePackage,
  setLocalHubDeployment,
  shouldIncludeLocalHub,
} from "../lib/action-platform/hybrid/local-hub";
import { getExecutableAction, listExecutableActions } from "../lib/action-platform/registry";
import { getActionHandler, clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { readRuntimeDispatchCount, resetRuntimeDispatchCount } from "../lib/action-platform/runtime";
import type { ActionManifest } from "../lib/action-platform/types";

const ACTION_ID = "utility.local-text-stats";
const SAMPLE = "Local Hub는 Desktop에서 invoke_registered를 실행한다.";
const UTTERANCE = `다음 텍스트의 글자 수와 단어 수, 문장 수를 분석해줘. ${SAMPLE}`;

const CORE_FILES = [
  "lib/action-platform/agent.ts",
  "lib/action-platform/discovery.ts",
  "lib/action-platform/composer.ts",
] as const;

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function buildManifest(): ActionManifest {
  return {
    id: ACTION_ID,
    name: "로컬 텍스트 통계",
    version: "1.0.0",
    description:
      "Local Hub에 설치된 텍스트 통계 Action입니다. 샘플·로컬 계산이며 외부 NLP API가 아닙니다.",
    category: "utility",
    intent: "text_stats_analysis",
    tags: ["utility", "text", "stats", "analysis", "fixture", "local"],
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: { text: { type: "string", description: "분석할 텍스트" } },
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
      creatorId: "local-hub-e2e",
      dataMode: "fixture",
      fixtureReason: "Local Hub deterministic string stats",
      testInput: { text: SAMPLE },
      minRows: 0,
      discoverySynonyms: ["글자 수", "단어 수", "문장 수"],
    },
  };
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-local-hub-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";
  process.env.RIMVIO_ENV = "desktop";
  clearActionHandlers();

  const coreHashes: Record<string, string> = {};
  for (const rel of CORE_FILES) {
    const source = await readFile(path.join(process.cwd(), rel), "utf8");
    assert.ok(!source.includes(ACTION_ID), `${rel} must not hardcode ${ACTION_ID}`);
    coreHashes[rel] = sha256(source);
  }

  try {
    assert.equal(shouldIncludeLocalHub(), true);

    const manifest = buildManifest();
    const entry = await publishLocalHubReleasePackage({
      manifest,
      release: { id: "rel_local", verified: true, readyToPublish: true },
      bundleFiles: [
        { path: "action.json", contents: JSON.stringify(manifest, null, 2) },
        {
          path: "handler.json",
          contents: JSON.stringify({ specVersion: "1", interpreter: "text_stats_v1" }),
        },
      ],
    });
    assert.equal(entry.source, "local");
    assert.equal(entry.runtimeHandlerInstalled, true);
    assert.equal(entry.interpreter, "text_stats_v1");
    assert.ok(getActionHandler(ACTION_ID));

    assert.ok(await getExecutableAction(ACTION_ID));
    assert.ok((await listExecutableActions()).some((action) => action.id === ACTION_ID));

    const hits = await discoverHubActions(UTTERANCE);
    assert.equal(hits[0]?.action.id, ACTION_ID);

    resetRuntimeDispatchCount();
    const run = await runProductAgent(UTTERANCE);
    assert.equal(run.status, "succeeded", run.message);
    assert.equal(run.plan[0]?.actionId, ACTION_ID);
    assert.equal(run.executions[0]?.verified, true);
    assert.equal(run.executions[0]?.output.accepted, true);
    assert.equal(readRuntimeDispatchCount(), 1);

    await setLocalHubDeployment(ACTION_ID, "disabled");
    assert.equal(getActionHandler(ACTION_ID), null);
    assert.equal(await getExecutableAction(ACTION_ID), null);
    resetRuntimeDispatchCount();
    const disabled = await runProductAgent(UTTERANCE);
    assert.equal(disabled.status, "failed");
    assert.equal(readRuntimeDispatchCount(), 0);

    await setLocalHubDeployment(ACTION_ID, "published");
    assert.ok(getActionHandler(ACTION_ID));
    assert.ok((await getLocalHubEntry(ACTION_ID))?.runtimeHandlerInstalled);
    resetRuntimeDispatchCount();
    const again = await runProductAgent(UTTERANCE);
    assert.equal(again.status, "succeeded", again.message);
    assert.equal(readRuntimeDispatchCount(), 1);

    for (const rel of CORE_FILES) {
      const source = await readFile(path.join(process.cwd(), rel), "utf8");
      assert.equal(sha256(source), coreHashes[rel], `${rel} changed`);
    }

    // SaaS: Local Hub not in Discovery
    process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "0";
    process.env.RIMVIO_ENV = "saas";
    assert.equal(shouldIncludeLocalHub(), false);
    assert.equal(await getExecutableAction(ACTION_ID), null);
    assert.ok(!(await listExecutableActions()).some((action) => action.id === ACTION_ID));

    console.log("test-local-hub-invoke: ok");
    console.log(
      JSON.stringify(
        {
          actionId: ACTION_ID,
          localHubPublish: true,
          runtimeHandlerInstalled: true,
          desktopDiscovery: true,
          saasDiscovery: false,
          agentCoreHardcodedActionId: false,
        },
        null,
        2,
      ),
    );
  } finally {
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
    delete process.env.RIMVIO_ENV;
  }
}

void main();
