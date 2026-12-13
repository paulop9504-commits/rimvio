import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createDesktopRuntimeAdapter,
  createWebRuntimeAdapter,
  importCloudActionToLocal,
  listLocalHubActions,
  publishLocalHubReleasePackage,
  resolveCapabilityOrExplain,
  resolveRuntimeAdapter,
  shouldIncludeLocalHub,
} from "../lib/action-platform/hybrid";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";
import { getActionHandler, clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import type { ActionManifest } from "../lib/action-platform/types";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-hybrid-"));
  process.env.ACTION_PLATFORM_ROOT = root;

  try {
    const web = createWebRuntimeAdapter();
    assert.equal(web.can("studio_ui"), true);
    assert.equal(web.can("local_filesystem"), false);
    assert.equal(web.can("local_terminal"), false);
    assert.equal(web.can("cloud_hub"), true);

    const desktop = createDesktopRuntimeAdapter(true);
    assert.equal(desktop.can("local_filesystem"), true);
    assert.equal(desktop.can("local_terminal"), true);
    assert.equal(desktop.describe("local_terminal").requiresApproval, true);

    const offline = createDesktopRuntimeAdapter(false);
    assert.equal(offline.info.environment, "local_first");
    assert.equal(offline.can("cloud_hub"), false);
    assert.equal(offline.can("offline_work"), true);

    const blocked = resolveCapabilityOrExplain("local_terminal", { environment: "saas" });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.message, /Desktop|terminal|unavailable/i);

    const okFs = resolveCapabilityOrExplain("local_filesystem", { environment: "desktop" });
    assert.equal(okFs.ok, true);

    const saas = resolveRuntimeAdapter({ environment: "saas" });
    assert.equal(saas.info.id, "web");

    const imported = await importCloudActionToLocal(BUILTIN_ACTIONS[0]!);
    assert.equal(imported.source, "imported_cloud");
    const listed = await listLocalHubActions();
    assert.ok(listed.some((row) => row.actionId === BUILTIN_ACTIONS[0]!.id));

    // Local Hub Release Package installs invoke_registered handler
    clearActionHandlers();
    process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";
    assert.equal(shouldIncludeLocalHub(), true);
    const localManifest: ActionManifest = {
      ...structuredClone(BUILTIN_ACTIONS[0]!),
      id: "utility.hybrid-local-stats",
      name: "하이브리드 로컬 통계",
      description: "Local Hub invoke_registered 샘플. 외부 NLP가 아닌 로컬 계산입니다.",
      intent: "text_stats_analysis",
      tags: ["utility", "text", "stats", "analysis", "fixture"],
      steps: [{ id: "analyze", type: "invoke_registered" }],
      verification: { rules: ["output_schema", "runtime_accepted"] },
      evidence: { required: ["runtime_result", "output_schema", "data_mode"] },
      metadata: {
        creatorId: "hybrid-test",
        dataMode: "fixture",
        fixtureReason: "local string stats",
        testInput: { text: "hi" },
        minRows: 0,
      },
      inputSchema: {
        type: "object",
        required: ["text"],
        properties: { text: { type: "string" } },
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
    };
    const localPub = await publishLocalHubReleasePackage({
      manifest: localManifest,
      release: { id: "rel_h", verified: true, readyToPublish: true },
      bundleFiles: [
        { path: "action.json", contents: JSON.stringify(localManifest, null, 2) },
        {
          path: "handler.json",
          contents: JSON.stringify({ specVersion: "1", interpreter: "text_stats_v1" }),
        },
      ],
    });
    assert.equal(localPub.runtimeHandlerInstalled, true);
    assert.ok(getActionHandler("utility.hybrid-local-stats"));

    console.log("test-hybrid-platform: ok");
  } finally {
    clearActionHandlers();
    delete process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB;
    await rm(root, { recursive: true, force: true });
  }
}

void main();
