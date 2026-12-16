import { createHash } from "node:crypto";
import type {
  ActionCandidate,
  KnowledgeExtraction,
  KnowledgeInput,
} from "@/lib/action-platform/knowledge-learning/types";
import { needsConfirmationFields } from "@/lib/action-platform/knowledge-learning/extract";
import { newId } from "@/lib/action-platform/store";

export type HubActionSummary = {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
};

/** Prefer reusing similar Hub Actions when title/domain overlap. */
export function findReusableHubAction(
  extraction: KnowledgeExtraction,
  catalog: HubActionSummary[],
): { id: string; reason: string } | null {
  const intent = (extraction.intent.value ?? "").toLowerCase();
  const domain = (extraction.domain.value ?? "").toLowerCase();
  for (const action of catalog) {
    const hay = `${action.id} ${action.name} ${action.description ?? ""} ${(action.tags ?? []).join(" ")}`.toLowerCase();
    if (domain && hay.includes(domain.split(".").pop() ?? domain)) {
      return { id: action.id, reason: `domain overlap with Hub Action ${action.id}` };
    }
    if (intent && intent.length > 4 && hay.includes(intent.slice(0, Math.min(12, intent.length)))) {
      return { id: action.id, reason: `intent overlap with Hub Action ${action.id}` };
    }
    if (/paint|그림판/.test(intent) && /paint/.test(action.id)) {
      return { id: action.id, reason: "paint domain Hub Action available" };
    }
  }
  return null;
}

export function bindHarness(extraction: KnowledgeExtraction): {
  harnessBinding: string | null;
  harnessCandidate: string | null;
} {
  const domain = extraction.domain.value ?? "";
  if (domain.includes("paint") || /paint|그림판/i.test(extraction.intent.value ?? "")) {
    return { harnessBinding: "studio_agent_harness", harnessCandidate: null };
  }
  if (domain.includes("file") || domain.includes("workspace")) {
    return { harnessBinding: "studio_agent_harness", harnessCandidate: null };
  }
  // Code existence ≠ runnable — propose candidate when no known binding.
  return { harnessBinding: null, harnessCandidate: `harness.candidate.${domain || "generic"}` };
}

export function decomposeIntoActions(input: {
  extraction: KnowledgeExtraction;
  knowledgeIds: string[];
  extractionRef: string;
  catalog: HubActionSummary[];
  inputs: KnowledgeInput[];
}): ActionCandidate[] {
  const reuse = findReusableHubAction(input.extraction, input.catalog);
  const harness = bindHarness(input.extraction);
  const needs = needsConfirmationFields(input.extraction);
  const title =
    input.extraction.intent.value?.slice(0, 80) ||
    input.inputs[0]?.title ||
    "Untitled Action Candidate";

  const inputs = input.extraction.inputs.value?.length
    ? input.extraction.inputs.value
    : ["note"];
  const outputs = input.extraction.outputs.value?.length
    ? input.extraction.outputs.value
    : ["result"];

  const inputSchemaDraft = {
    type: "object",
    properties: Object.fromEntries(inputs.map((key) => [sanitizeKey(key), { type: "string" }])),
    required: [],
  };
  const outputSchemaDraft = {
    type: "object",
    properties: Object.fromEntries(outputs.map((key) => [sanitizeKey(key), { type: "string" }])),
    required: ["ok"],
  };

  const deps = analyzeDependencies(input.extraction, input.inputs);
  const candidate: ActionCandidate = {
    id: newId("acand"),
    title,
    summary: input.extraction.procedure.value?.slice(0, 3).join(" → ") || title,
    reuseActionId: reuse?.id ?? null,
    reuseReason: reuse?.reason ?? null,
    extractionRef: input.extractionRef,
    knowledgeIds: input.knowledgeIds,
    metadata: {
      intent: input.extraction.intent.value ?? "unknown",
      domain: input.extraction.domain.value ?? "unknown",
      permissions: input.extraction.permissions.value ?? [],
      sideEffects: input.extraction.expectedEffects.value ?? [],
    },
    inputSchemaDraft,
    outputSchemaDraft,
    harnessBinding: harness.harnessBinding,
    harnessCandidate: harness.harnessCandidate,
    runtimeRequirements: deps.runtime,
    dependencies: deps.packages,
    generatedCode: null,
    generatedTests: null,
    lifecycle: "DRAFT",
    needsConfirmation: needs,
  };

  // Split recovery as optional secondary candidate when present and distinct.
  const recovery = input.extraction.recoveryStrategy.value;
  if (recovery && recovery.length > 8 && !reuse) {
    return [
      candidate,
      {
        ...candidate,
        id: newId("acand"),
        title: `${title} · recovery`,
        summary: recovery.slice(0, 120),
        metadata: {
          ...candidate.metadata,
          intent: `recover:${candidate.metadata.intent}`,
        },
        lifecycle: "DRAFT",
      },
    ];
  }
  return [candidate];
}

function sanitizeKey(raw: string): string {
  const key = raw.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^(\d)/, "_$1").slice(0, 40);
  return key || "field";
}

export function analyzeDependencies(
  extraction: KnowledgeExtraction,
  inputs: KnowledgeInput[],
): { runtime: string[]; packages: string[] } {
  const body = inputs.map((item) => item.body).join("\n");
  const runtime: string[] = ["studio_workspace"];
  const packages: string[] = [];
  if (/paint|mspaint|그림판/i.test(body) || extraction.domain.value?.includes("paint")) {
    runtime.push("windows-local", "desktop_ui");
  }
  if (/playwright|browser/i.test(body)) runtime.push("browser");
  if (/supabase/i.test(body)) packages.push("@supabase/supabase-js");
  if (/xlsx|excel/i.test(body)) packages.push("xlsx");
  return { runtime: [...new Set(runtime)], packages: [...new Set(packages)] };
}

export function contentHash(parts: string[]): string {
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}
