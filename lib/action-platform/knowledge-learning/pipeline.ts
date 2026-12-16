/**
 * Phase 11 pipeline: Human Knowledge → Extract → Decompose → Standardize →
 * Implement → Test → Verify → (wait) Human Approval → Hub Registration.
 * Never promote a successful run straight to verified knowledge.
 */
import { createHash } from "node:crypto";
import { contentHash, decomposeIntoActions, type HubActionSummary } from "@/lib/action-platform/knowledge-learning/decompose";
import { extractKnowledge } from "@/lib/action-platform/knowledge-learning/extract";
import {
  generateActionCode,
  generateActionTests,
  runMockCandidateTest,
  runRealCandidateTest,
} from "@/lib/action-platform/knowledge-learning/generate";
import { maskSecretsAndPii, redactObject } from "@/lib/action-platform/knowledge-learning/redact";
import { loadKnowledgeRecord, saveKnowledgeRecord } from "@/lib/action-platform/knowledge-learning/store";
import type {
  KnowledgeInput,
  KnowledgeJobStatus,
  KnowledgeRecord,
  KnowledgeSourceKind,
} from "@/lib/action-platform/knowledge-learning/types";
import { loadStudioJob, saveStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import { markStudioJobCancelled } from "@/lib/action-platform/coding-agent/async-job/cas-claim";
import type { StudioJobRecord } from "@/lib/action-platform/coding-agent/async-job/types";
import { newId } from "@/lib/action-platform/store";

export function ingestKnowledgeInput(input: {
  projectId: string;
  kind: KnowledgeSourceKind;
  title: string;
  body: string;
  sample?: Record<string, unknown> | null;
  runRef?: KnowledgeInput["runRef"];
  createdBy?: string | null;
}): KnowledgeInput {
  return {
    id: newId("kin"),
    projectId: input.projectId,
    kind: input.kind,
    title: maskSecretsAndPii(input.title).slice(0, 200),
    body: maskSecretsAndPii(input.body).slice(0, 50_000),
    sample: input.sample ? (redactObject(input.sample) as Record<string, unknown>) : null,
    runRef: input.runRef ?? null,
    createdAt: new Date().toISOString(),
    createdBy: input.createdBy ?? null,
  };
}

/**
 * Persist a knowledge record and enqueue it on the Studio async queue (Phase B).
 * Returns immediately — extraction/generation/testing run in the claimed worker.
 */
export async function createKnowledgeRecord(input: {
  projectId: string;
  title: string;
  inputs: KnowledgeInput[];
  userId?: string | null;
  catalog?: HubActionSummary[];
  allowRealRuntimeTest?: boolean;
  /** Tests/inline callers claim explicitly; default true schedules the shared worker. */
  kickWorker?: boolean;
}): Promise<KnowledgeRecord> {
  const now = new Date().toISOString();
  const id = newId("know");
  const record: KnowledgeRecord = {
    id,
    projectId: input.projectId,
    userId: input.userId ?? null,
    title: maskSecretsAndPii(input.title),
    inputs: input.inputs,
    extraction: null,
    candidates: [],
    actionLinks: [],
    lifecycle: "DRAFT",
    version: {
      version: "0.1.0",
      sourceRefs: input.inputs.map((item) => item.id),
      contentHash: contentHash(input.inputs.map((item) => item.body)),
      history: [{ at: now, kind: "created", note: "ingested" }],
      relatedActionIds: [],
      relatedHarnessIds: [],
      createdAt: now,
      updatedAt: now,
    },
    jobStatus: "QUEUED",
    evidenceRefs: [],
    mockTestResult: null,
    realTestResult: null,
    approval: { status: "pending", at: null, note: null },
    publishedActionId: null,
    publishedVersion: null,
    message: "queued",
    createdAt: now,
    updatedAt: now,
    cancelledAt: null,
  };
  await saveKnowledgeRecord(record);

  const job: StudioJobRecord = {
    id: record.id,
    projectId: record.projectId,
    userId: input.userId ?? null,
    kind: "knowledge_learning",
    status: "queued",
    taskId: record.id,
    workerId: null,
    fenceToken: 0,
    leaseExpiresAt: null,
    attempt: 0,
    maxAttempts: 3,
    payload: {
      userRequest: record.title,
      mode: "knowledge_learning",
      knowledge: {
        catalog: input.catalog ?? [],
        allowRealRuntimeTest: input.allowRealRuntimeTest ?? false,
      },
    },
    progress: { stage: "knowledge", phase: "QUEUED", message: "queued" },
    error: null,
    createdAt: now,
    updatedAt: now,
    claimedAt: null,
    completedAt: null,
  };
  await saveStudioJob(job);
  if (input.kickWorker !== false) {
    const { scheduleStudioJobWorker } = await import("@/lib/action-platform/coding-agent/async-job/worker");
    scheduleStudioJobWorker({ projectId: record.projectId });
  }
  return record;
}

export async function cancelKnowledgeJob(knowledgeId: string): Promise<KnowledgeRecord | null> {
  const record = await loadKnowledgeRecord(knowledgeId);
  const job = await loadStudioJob(knowledgeId);
  if (!record || !job) return null;
  if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") return record;
  // Bumps the fence so an in-flight worker's next write is rejected (same as coding jobs).
  await markStudioJobCancelled(knowledgeId);
  record.jobStatus = "CANCELLED";
  record.cancelledAt = new Date().toISOString();
  record.message = "cancelled";
  await saveKnowledgeRecord(record);
  return record;
}

export type KnowledgePipelineHooks = {
  /** Phase B: true once the claimed job was cancelled or its fence was lost. */
  isCancelled?: () => Promise<boolean>;
  /** Phase B: mirror the phase onto job.progress + heartbeat the lease. */
  onPhase?: (status: KnowledgeJobStatus, message: string) => Promise<void>;
};

async function setStatus(
  record: KnowledgeRecord,
  status: KnowledgeJobStatus,
  message: string,
  hooks: KnowledgePipelineHooks,
) {
  record.jobStatus = status;
  record.message = message;
  await saveKnowledgeRecord(record);
  if (hooks.onPhase) await hooks.onPhase(status, message);
}

class KnowledgeCancelled extends Error {}

async function checkpoint(hooks: KnowledgePipelineHooks): Promise<void> {
  if (hooks.isCancelled && (await hooks.isCancelled())) throw new KnowledgeCancelled("cancelled");
}

/**
 * Run extract→…→verify. Stops at WAITING_FOR_APPROVAL.
 * Does not publish. Does not auto-run extracted code on real Runtime.
 */
export async function runKnowledgePipeline(input: {
  knowledgeId: string;
  catalog?: HubActionSummary[];
  allowRealRuntimeTest?: boolean;
} & KnowledgePipelineHooks): Promise<KnowledgeRecord> {
  const record = await loadKnowledgeRecord(input.knowledgeId);
  if (!record) throw new Error("knowledge record missing");
  if (record.jobStatus === "CANCELLED" || record.cancelledAt) return record;

  const step = async (status: KnowledgeJobStatus, message: string) => {
    await checkpoint(input);
    await setStatus(record, status, message, input);
  };

  try {
    await step("EXTRACTING", "extracting knowledge fields");
    record.extraction = extractKnowledge(record.inputs);
    record.lifecycle = "NEEDS_REVIEW";
    record.version.history.push({
      at: new Date().toISOString(),
      kind: "modified",
      note: "extraction complete — inferences tagged, not stored as fact",
    });

    await step("STRUCTURING", "decomposing into Action candidates");
    const candidates = decomposeIntoActions({
      extraction: record.extraction,
      knowledgeIds: [record.id],
      extractionRef: createHash("sha256").update(JSON.stringify(record.extraction)).digest("hex").slice(0, 12),
      catalog: input.catalog ?? [],
      inputs: record.inputs,
    });
    record.candidates = candidates;
    record.actionLinks = candidates.flatMap((candidate) =>
      candidate.knowledgeIds.map((kid) => ({
        knowledgeId: kid,
        actionCandidateId: candidate.id,
        relation: "derived_from" as const,
      })),
    );

    await step("GENERATING", "generating schemas/code/tests");
    for (const candidate of record.candidates) {
      candidate.generatedCode = generateActionCode(candidate, record.extraction!);
      candidate.generatedTests = generateActionTests(candidate);
      candidate.lifecycle = "TESTING";
      if (candidate.harnessBinding) {
        record.version.relatedHarnessIds = [...new Set([...record.version.relatedHarnessIds, candidate.harnessBinding])];
      }
      if (candidate.reuseActionId) {
        record.version.relatedActionIds = [...new Set([...record.version.relatedActionIds, candidate.reuseActionId])];
      }
    }

    await step("TESTING", "mock vs real tests (separated)");
    const primary = record.candidates[0];
    record.mockTestResult = primary ? runMockCandidateTest(primary) : { ok: false, detail: "no candidate" };
    record.realTestResult = primary
      ? runRealCandidateTest({ candidate: primary, allowReal: input.allowRealRuntimeTest })
      : { ok: false, detail: "no candidate", skipped: true };

    await step("VERIFYING", "verification without claiming Hub publish");
    const mockOk = record.mockTestResult?.ok === true;
    if (!mockOk) {
      record.lifecycle = "FAILED";
      for (const candidate of record.candidates) candidate.lifecycle = "FAILED";
      record.version.history.push({ at: new Date().toISOString(), kind: "failed", note: record.mockTestResult?.detail ?? "mock failed" });
      await setStatus(record, "FAILED", record.mockTestResult?.detail ?? "verification failed", input);
      return record;
    }

    // VERIFIED requires tests — mock passed. Real may be skipped (env limit).
    record.lifecycle = "VERIFIED";
    for (const candidate of record.candidates) candidate.lifecycle = "VERIFIED";
    record.evidenceRefs.push(`mock:${record.id}:${record.mockTestResult?.detail ?? ""}`);
    if (record.realTestResult?.skipped) {
      record.evidenceRefs.push(`real_skipped:${record.realTestResult.reason ?? ""}`);
    }
    record.version.history.push({
      at: new Date().toISOString(),
      kind: "verified",
      note: `mock ok; real=${record.realTestResult?.skipped ? "skipped" : record.realTestResult?.ok ? "ok" : "blocked"}`,
    });
    record.version.updatedAt = new Date().toISOString();

    await step("WAITING_FOR_APPROVAL", "human approval required before Hub registration");
    return record;
  } catch (error) {
    if (error instanceof KnowledgeCancelled) {
      record.jobStatus = "CANCELLED";
      record.cancelledAt = record.cancelledAt ?? new Date().toISOString();
      record.message = "cancelled";
      await saveKnowledgeRecord(record);
      return record;
    }
    const message = error instanceof Error ? error.message : "knowledge pipeline failed";
    record.lifecycle = "FAILED";
    await setStatus(record, "FAILED", message, input);
    return record;
  }
}

/** Claim + heartbeat through the shared Phase B worker (knowledge jobs only). */
export async function tickKnowledgeWorker(input?: {
  projectId?: string;
}): Promise<{ ran: boolean; knowledgeId?: string; status?: string; reason?: string }> {
  const { tickStudioJobWorker } = await import("@/lib/action-platform/coding-agent/async-job/worker");
  const tick = await tickStudioJobWorker({ projectId: input?.projectId, kinds: ["knowledge_learning"] });
  return { ran: tick.ran, knowledgeId: tick.jobId, status: tick.status, reason: tick.reason };
}
