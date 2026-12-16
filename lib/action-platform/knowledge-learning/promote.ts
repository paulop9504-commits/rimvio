/**
 * Promotion only after metadata, schemas, runtime/harness, permissions,
 * tests, verification criteria, and human approval.
 * Never overwrite Hub Actions — new version, keep old.
 */
import { createGovernanceRecord, runFullTrustPipeline } from "@/lib/action-platform/action-trust/engine";
import { saveGovernanceRecord } from "@/lib/action-platform/action-trust/store";
import { publishAction } from "@/lib/action-platform/registry";
import { loadStudioJob, saveStudioJob } from "@/lib/action-platform/coding-agent/async-job/job-store";
import { loadKnowledgeRecord, saveKnowledgeRecord } from "@/lib/action-platform/knowledge-learning/store";
import type { KnowledgeRecord } from "@/lib/action-platform/knowledge-learning/types";
import { validateActionManifest } from "@/lib/action-platform/validate";
import type { ActionManifest } from "@/lib/action-platform/types";
import { ensureDir, newId, platformRoot, safeSegment, writeJson } from "@/lib/action-platform/store";
import path from "node:path";

export async function approveKnowledge(input: {
  knowledgeId: string;
  note?: string;
}): Promise<KnowledgeRecord> {
  const record = await loadKnowledgeRecord(input.knowledgeId);
  if (!record) throw new Error("knowledge missing");
  if (record.jobStatus === "CANCELLED") throw new Error("cancelled");
  if (record.lifecycle !== "VERIFIED") throw new Error("not verified — cannot approve");
  if (record.mockTestResult?.ok !== true) throw new Error("mock tests required before approval");
  record.approval = {
    status: "approved",
    at: new Date().toISOString(),
    note: input.note ?? "human approved",
  };
  record.lifecycle = "APPROVED";
  for (const candidate of record.candidates) candidate.lifecycle = "APPROVED";
  record.version.history.push({
    at: new Date().toISOString(),
    kind: "approved",
    note: record.approval.note ?? "approved",
  });
  await saveKnowledgeRecord(record);
  return record;
}

export function buildManifestFromCandidate(record: KnowledgeRecord): ActionManifest {
  const candidate = record.candidates[0];
  if (!candidate) throw new Error("no candidate");
  if (record.approval.status !== "approved") throw new Error("unapproved never published");
  if (candidate.lifecycle !== "APPROVED" && candidate.lifecycle !== "VERIFIED") {
    throw new Error("candidate not approved");
  }

  const version = bumpPatch(record.publishedVersion ?? record.version.version);
  const domainSlug = (candidate.metadata.domain || "generic")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/\./g, "-")
    .slice(0, 32);
  const actionId =
    candidate.reuseActionId ??
    `learned_${domainSlug}_${candidate.id.slice(-6).toLowerCase()}`;
  // `studio-result-*` is the fixture namespace the runtime loader resolves from the platform fixtures dir.
  const fixtureId = `studio-result-learned-${candidate.id.slice(-8).toLowerCase()}`;

  const manifest: ActionManifest = {
    id: actionId,
    name: candidate.title.slice(0, 40),
    version,
    description: `${candidate.summary}. 샘플 데이터입니다. learned from knowledge ${record.id}.`,
    category: "learned",
    intent: "knowledge_learned_action",
    role: "create",
    tags: ["learned", "fixture", domainSlug || "generic"].filter((tag, index, all) => all.indexOf(tag) === index),
    inputSchema: {
      type: "object",
      properties: { note: { type: "string", description: "메모" } },
      required: [],
    },
    outputSchema: {
      type: "object",
      properties: {
        fileName: { type: "string" },
        rowCount: { type: "number" },
        dataMode: { type: "string" },
      },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["Knowledge extraction verified", "Human approval recorded"],
    steps: [
      { id: "table", type: "emit_table", fixtureId, title: candidate.title.slice(0, 40) },
      { id: "file", type: "write_xlsx", from: "table", filename: "learned-result.xlsx" },
    ],
    effects: candidate.metadata.sideEffects.length
      ? candidate.metadata.sideEffects.map((effect) => effect.slice(0, 80))
      : ["Write fixture table from learned knowledge"],
    permissions: [
      {
        id: "local-file",
        label: "결과 파일 생성",
        scope: "workspace-artifact",
        risk: "low",
      },
    ],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] },
    dependencies: [],
    metadata: {
      creatorId: "knowledge-learning",
      dataMode: "fixture",
      fixtureReason: `Phase 11 learned Action knowledge=${record.id} harness=${candidate.harnessBinding ?? "none"}`,
      testInput: { note: "fixture" },
      minRows: 1,
      discoverySynonyms: [record.id, candidate.id, ...(candidate.needsConfirmation.slice(0, 4))],
    },
  };

  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(`manifest invalid: ${parsed.errors.join("; ")}`);
  return parsed.manifest;
}

/** Register as new versioned package under platform — does not overwrite prior Hub ids' files. */
export async function publishApprovedKnowledge(input: {
  knowledgeId: string;
}): Promise<{
  record: KnowledgeRecord;
  actionId: string;
  version: string;
  packagePath: string;
  /** false when an existing Hub Action was reused instead of registering a duplicate. */
  registered: boolean;
  /** Phase 12 state after the automatic scan — new Actions start unapproved (DRAFT). */
  governanceState: string | null;
}> {
  const record = await loadKnowledgeRecord(input.knowledgeId);
  if (!record) throw new Error("knowledge missing");
  if (record.approval.status !== "approved") throw new Error("unapproved never published for general use");
  if (record.mockTestResult?.ok !== true) throw new Error("tests required");
  if (record.lifecycle === "FAILED") throw new Error("failed knowledge cannot publish");

  const manifest = buildManifestFromCandidate(record);
  const dir = path.join(
    platformRoot(),
    "learned-actions",
    safeSegment(manifest.id),
    safeSegment(manifest.version),
  );
  await ensureDir(dir);
  const candidate = record.candidates[0];
  const tableStep = manifest.steps.find((step) => step.type === "emit_table");
  if (tableStep && tableStep.type === "emit_table") {
    await ensureDir(path.join(platformRoot(), "fixtures"));
    await writeJson(path.join(platformRoot(), "fixtures", `${tableStep.fixtureId}.json`), {
      title: candidate?.title ?? "Learned",
      columns: ["항목", "값"],
      rows: [
        ["knowledgeId", record.id],
        ["candidateId", candidate?.id ?? ""],
        ["summary", (candidate?.summary ?? "").slice(0, 200)],
      ],
    });
  }
  await writeJson(path.join(dir, "action.json"), manifest);
  await writeJson(path.join(dir, "meta.json"), {
    knowledgeId: record.id,
    candidateId: candidate?.id,
    publishedAt: new Date().toISOString(),
    evidenceRefs: record.evidenceRefs,
    priorVersion: record.publishedVersion,
  });
  if (candidate?.generatedCode) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(dir, "handler.draft.ts"), candidate.generatedCode, "utf8");
  }

  // Hub registration: a reused Action keeps its existing registry entry (never overwritten);
  // a new learned Action is registered as a new version so Discovery/Composition can run it.
  let registered = false;
  let governanceState: string | null = null;
  if (!candidate?.reuseActionId) {
    await publishAction(manifest);
    registered = true;
    const governance = runFullTrustPipeline({
      manifest,
      record: createGovernanceRecord({ manifest }),
      hasVerificationEvidence: record.mockTestResult?.ok === true,
      harnessCompatible: true,
    });
    await saveGovernanceRecord(governance);
    governanceState = governance.state;
  }

  record.publishedActionId = manifest.id;
  record.publishedVersion = manifest.version;
  record.lifecycle = "PUBLISHED";
  for (const item of record.candidates) item.lifecycle = "PUBLISHED";
  record.jobStatus = "COMPLETED";
  record.message = `published ${manifest.id}@${manifest.version}`;
  record.version.relatedActionIds = [...new Set([...record.version.relatedActionIds, manifest.id])];
  record.version.history.push({
    at: new Date().toISOString(),
    kind: "published",
    note: `${manifest.id}@${manifest.version} (old versions preserved)`,
  });
  // Bump knowledge version — never overwrite.
  record.version.version = bumpPatch(record.version.version);
  record.version.updatedAt = new Date().toISOString();
  await saveKnowledgeRecord(record);
  const job = await loadStudioJob(record.id);
  if (job && job.status === "awaiting_approval") {
    job.status = "completed";
    job.completedAt = new Date().toISOString();
    job.progress = { ...job.progress, phase: "COMPLETED", message: record.message };
    await saveStudioJob(job);
  }
  return {
    record,
    actionId: manifest.id,
    version: manifest.version,
    packagePath: dir,
    registered,
    governanceState,
  };
}

function bumpPatch(version: string): string {
  const parts = version.split(".").map((part) => Number(part));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return `0.1.${Date.now() % 1000}`;
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

export async function rejectKnowledge(knowledgeId: string, note: string): Promise<KnowledgeRecord> {
  const record = await loadKnowledgeRecord(knowledgeId);
  if (!record) throw new Error("knowledge missing");
  record.approval = { status: "rejected", at: new Date().toISOString(), note };
  record.lifecycle = "FAILED";
  record.jobStatus = "FAILED";
  record.message = note;
  await saveKnowledgeRecord(record);
  return record;
}
