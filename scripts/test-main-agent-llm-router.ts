/**
 * Main Agent model router + product turn metadata (no network).
 */
import assert from "node:assert/strict";
import {
  beginAgentProductTurn,
  clearLastAgentProductTurnForTests,
} from "@/lib/context-run/agent-product-pipeline";
import {
  classifyAgentSurface,
  readMainAgentLlmAvailability,
  resolveMainAgentModel,
} from "@/lib/main-agent";

clearLastAgentProductTurnForTests();

const model = resolveMainAgentModel();
assert.ok(model.id);
assert.ok(["openai", "gemini"].includes(model.provider));

const availability = readMainAgentLlmAvailability();
assert.equal(typeof availability.anyConfigured, "boolean");

assert.equal(classifyAgentSurface("/"), "main");
assert.equal(classifyAgentSurface("/creator/learn"), "hub");

const turn = beginAgentProductTurn({
  contextEventId: "ctx-test-main-llm",
  utterance: "오사카 호텔 찾아줘",
  source: "context-run",
});

assert.equal(turn.mainAgentModelId, model.id);
assert.equal(turn.mainAgentLlmConfigured, availability.anyConfigured);
assert.ok(turn.stagesCompleted.includes("intent"));

console.log("test-main-agent-llm-router: ok", {
  modelId: model.id,
  llmConfigured: availability.anyConfigured,
});
