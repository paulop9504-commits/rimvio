/**
 * Main Agent planner assist — LLM fallback after deterministic Capability Index (ADR-045).
 * Never chooses Commit; returns short work-log only.
 */

import type { CapabilityIntentResolution } from "@/lib/rimvio-index/types";
import { callMainAgentLlmJson } from "@/lib/main-agent/llm-client";
import { isMainAgentLlmConfigured } from "@/lib/main-agent/model-router";

export type MainAgentPlannerAssistResult = {
  readonly applied: boolean;
  readonly workLogKo: string | null;
  readonly modelId: string | null;
};

export async function runMainAgentPlannerAssist(input: {
  readonly utterance: string;
  readonly capabilityIntent: CapabilityIntentResolution | null;
  readonly preferredModelId?: string | null;
}): Promise<MainAgentPlannerAssistResult> {
  if (!isMainAgentLlmConfigured()) {
    return { applied: false, workLogKo: null, modelId: null };
  }

  const intent = input.capabilityIntent;
  if (!intent || intent.reuse.decision !== "create") {
    return { applied: false, workLogKo: null, modelId: null };
  }

  const { text, modelId } = await callMainAgentLlmJson(
    {
    systemPrompt: [
      "You are Rimvio Main Agent planner assist.",
      "Return JSON: { \"workLogKo\": string }",
      "One Korean sentence, work log tone, no markdown.",
      "Do not invent prices, bookings, or commits.",
      "Suggest the next preparation step only.",
    ].join(" "),
    userText: JSON.stringify({
      utterance: input.utterance,
      reuse: intent.reuse.decision,
      reasonKo: intent.reuse.reasonKo,
    }),
      temperature: 0.2,
    },
    { preferredModelId: input.preferredModelId },
  );

  if (!text) {
    return { applied: false, workLogKo: null, modelId };
  }

  try {
    const parsed = JSON.parse(text) as { workLogKo?: string };
    const workLogKo = parsed.workLogKo?.trim();
    if (!workLogKo) {
      return { applied: false, workLogKo: null, modelId };
    }
    return { applied: true, workLogKo, modelId };
  } catch {
    return { applied: false, workLogKo: null, modelId };
  }
}
