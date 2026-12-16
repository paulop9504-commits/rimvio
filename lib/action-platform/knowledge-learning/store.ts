import { readdir } from "node:fs/promises";
import path from "node:path";
import type { KnowledgeRecord } from "@/lib/action-platform/knowledge-learning/types";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import { createServiceRoleClient } from "@/lib/supabase/admin";

function knowledgeRoot(): string {
  return path.join(platformRoot(), "knowledge-learning");
}

function recordPath(id: string): string {
  return path.join(knowledgeRoot(), "records", safeSegment(id), "record.json");
}

export async function saveKnowledgeRecord(record: KnowledgeRecord): Promise<void> {
  record.updatedAt = new Date().toISOString();
  await ensureDir(path.dirname(recordPath(record.id)));
  await writeJson(recordPath(record.id), record);
  await dualWriteKnowledge(record).catch(() => undefined);
}

export async function loadKnowledgeRecord(id: string): Promise<KnowledgeRecord | null> {
  return readJson<KnowledgeRecord>(recordPath(id));
}

export async function listKnowledgeForProject(projectId: string): Promise<KnowledgeRecord[]> {
  const dir = path.join(knowledgeRoot(), "records");
  let ids: string[] = [];
  try {
    ids = await readdir(dir);
  } catch {
    return [];
  }
  const out: KnowledgeRecord[] = [];
  for (const id of ids) {
    const record = await loadKnowledgeRecord(id);
    if (record?.projectId === projectId) out.push(record);
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function clearKnowledgeLearningForTests(): Promise<void> {
  // Test helper — only used from scripts with ACTION_PLATFORM_ROOT temp dir.
  const { rm } = await import("node:fs/promises");
  await rm(knowledgeRoot(), { recursive: true, force: true });
}

/** Best-effort mirror to Supabase (085). File store remains the offline SSOT. */
async function dualWriteKnowledge(record: KnowledgeRecord): Promise<void> {
  const admin = createServiceRoleClient();
  if (!admin) return;
  await admin.from("studio_knowledge_records" as never).upsert({
    id: record.id,
    project_id: record.projectId,
    user_id: record.userId ?? null,
    title: record.title,
    lifecycle: record.lifecycle,
    job_status: record.jobStatus,
    version: record.version.version,
    content_hash: record.version.contentHash,
    inputs: record.inputs,
    extraction: record.extraction,
    candidates: record.candidates,
    mock_test_result: record.mockTestResult,
    real_test_result: record.realTestResult,
    approval: record.approval,
    evidence_refs: record.evidenceRefs,
    version_history: record.version.history,
    published_action_id: record.publishedActionId,
    published_version: record.publishedVersion,
    message: record.message,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    cancelled_at: record.cancelledAt,
  } as never);
  if (record.actionLinks.length) {
    await admin.from("studio_knowledge_action_links" as never).upsert(
      record.actionLinks.map((link) => ({
        knowledge_id: record.id,
        candidate_id: link.actionCandidateId,
        action_id:
          record.candidates.find((candidate) => candidate.id === link.actionCandidateId)?.reuseActionId ??
          record.publishedActionId,
        relation: link.relation,
      })) as never,
    );
  }
}