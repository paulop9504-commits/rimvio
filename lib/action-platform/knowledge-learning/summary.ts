import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";
import type { KnowledgeRecord } from "@/lib/action-platform/knowledge-learning/types";

/**
 * Poll payload shared by the HTTP routes and the Studio UI. Shows provenance and mock/real
 * separately so the UI never presents a mock pass as a real one.
 */
export function summarizeKnowledge(record: KnowledgeRecord, job: StudioJobRecord | null) {
  return {
    id: record.id,
    title: record.title,
    lifecycle: record.lifecycle,
    jobStatus: record.jobStatus,
    queueStatus: job?.status ?? null,
    phase: job?.progress.phase ?? null,
    message: record.message,
    version: record.version.version,
    history: record.version.history,
    inputs: record.inputs.map((input) => ({ id: input.id, kind: input.kind, title: input.title })),
    extraction: record.extraction,
    candidates: record.candidates.map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      summary: candidate.summary,
      lifecycle: candidate.lifecycle,
      reuseActionId: candidate.reuseActionId,
      reuseReason: candidate.reuseReason,
      permissions: candidate.metadata.permissions,
      sideEffects: candidate.metadata.sideEffects,
      dependencies: candidate.dependencies,
      runtimeRequirements: candidate.runtimeRequirements,
      harnessBinding: candidate.harnessBinding,
      needsConfirmation: candidate.needsConfirmation,
      generatedCode: candidate.generatedCode,
      generatedTests: candidate.generatedTests,
    })),
    mockTestResult: record.mockTestResult,
    realTestResult: record.realTestResult,
    approval: record.approval,
    publishedActionId: record.publishedActionId,
    publishedVersion: record.publishedVersion,
    evidenceRefs: record.evidenceRefs,
    updatedAt: record.updatedAt,
  };
}

export type KnowledgeSummary = ReturnType<typeof summarizeKnowledge>;
