import type { ActionCandidate, KnowledgeExtraction } from "@/lib/action-platform/knowledge-learning/types";
import { maskSecretsAndPii } from "@/lib/action-platform/knowledge-learning/redact";
import { assessCommand } from "@/lib/action-platform/coding-agent/foundation";

/** Generate draft Action code — never auto-run. Dangerous cmds blocked. */
export function generateActionCode(candidate: ActionCandidate, extraction: KnowledgeExtraction): string {
  const steps = (extraction.procedure.value ?? []).map((step) => maskSecretsAndPii(step));
  for (const step of steps) {
    const assessed = assessCommand(step);
    if (assessed.decision === "block") {
      throw new Error(`blocked dangerous procedure step: ${assessed.reason}`);
    }
  }
  const handler = `/**
 * DRAFT Action candidate — not Hub-published.
 * Auto-run forbidden until VERIFIED + human APPROVED.
 */
export const actionCandidateId = ${JSON.stringify(candidate.id)};
export const reuseActionId = ${JSON.stringify(candidate.reuseActionId)};
export const inputSchema = ${JSON.stringify(candidate.inputSchemaDraft, null, 2)} as const;
export const outputSchema = ${JSON.stringify(candidate.outputSchemaDraft, null, 2)} as const;

export async function run(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  // Structured stub — harness binding: ${candidate.harnessBinding ?? candidate.harnessCandidate ?? "none"}
  const steps = ${JSON.stringify(steps, null, 2)};
  return {
    ok: true,
    draft: true,
    candidateId: actionCandidateId,
    stepsAttempted: steps.length,
    note: "mock-safe stub; real runtime requires verification + approval",
    inputKeys: Object.keys(input),
  };
}
`;
  return handler;
}

export function generateActionTests(candidate: ActionCandidate): string {
  return `import assert from "node:assert/strict";
import { run, inputSchema, outputSchema } from "./handler.draft";

export async function testMockCandidate(): Promise<void> {
  assert.equal(inputSchema.type, "object");
  assert.equal(outputSchema.type, "object");
  const result = await run({ note: "fixture" });
  assert.equal(result.ok, true);
  assert.equal(result.draft, true);
  assert.equal(result.candidateId, ${JSON.stringify(candidate.id)});
}
`;
}

export function runMockCandidateTest(candidate: ActionCandidate): { ok: boolean; detail: string } {
  if (!candidate.generatedCode || !candidate.generatedTests) {
    return { ok: false, detail: "missing generated code/tests — cannot VERIFIED" };
  }
  if (!candidate.inputSchemaDraft || !candidate.outputSchemaDraft) {
    return { ok: false, detail: "missing schemas" };
  }
  if (!(candidate.harnessBinding || candidate.harnessCandidate)) {
    return { ok: false, detail: "no harness binding or candidate — code ≠ runnable" };
  }
  // Mock path only — does not claim real Runtime success.
  return { ok: true, detail: "mock schema+stub checks passed (not real runtime)" };
}

export function runRealCandidateTest(input: {
  candidate: ActionCandidate;
  allowReal?: boolean;
}): { ok: boolean; detail: string; skipped?: boolean; reason?: string } {
  if (!input.allowReal) {
    return {
      ok: false,
      detail: "real runtime test skipped",
      skipped: true,
      reason: "env: set allowReal only in controlled Local Agent runs",
    };
  }
  if (!input.candidate.harnessBinding) {
    return { ok: false, detail: "real test requires existing harness binding", skipped: false };
  }
  // Real path still does not auto-execute untrusted generated code.
  return {
    ok: false,
    detail: "real execution of extracted code is blocked until APPROVED promotion",
    skipped: false,
    reason: "security: no auto-run of extracted code",
  };
}
