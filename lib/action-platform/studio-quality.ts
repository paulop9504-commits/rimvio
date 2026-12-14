import { readdir } from "node:fs/promises";
import path from "node:path";
import { getActionDeployment } from "@/lib/action-platform/registry";
import { readEvidence, readExecution } from "@/lib/action-platform/runtime";
import { getProject, listProjectFiles, listReleases } from "@/lib/action-platform/studio";
import { platformRoot } from "@/lib/action-platform/store";
import type { EvidenceRecord, ReleasePackage } from "@/lib/action-platform/types";
import { searchResources } from "@/lib/resource-pools/catalog";
import { listAttachedResources, readProjectResourceManifest } from "@/lib/resource-pools/project-refs";
import { readCompositionEvidence } from "@/lib/resource-composition/evidence";

export type StudioSearchHit = {
  kind: "file" | "resource" | "content";
  id: string;
  title: string;
  detail: string;
  path?: string;
  pool?: string;
  version?: string;
};

export type StudioQualitySnapshot = {
  projectId: string;
  validation: {
    guideline: "pass" | "fail" | "none";
    readyToPublish: boolean;
    verified: boolean;
    issues: string[];
  };
  publishGate: {
    canPublish: boolean;
    blockers: string[];
    releaseId: string | null;
  };
  evidence: Array<{
    id: string;
    kind: "action" | "composition";
    actionId: string | null;
    verified: boolean | null;
    outcome: string | null;
    createdAt: string;
  }>;
  versions: Array<{
    id: string;
    version: string;
    verified: boolean;
    readyToPublish: boolean;
    createdAt: string;
  }>;
  dependencies: Array<{
    pool: string;
    id: string;
    version: string;
    name: string;
    resolved: boolean;
  }>;
  deployments: {
    actionId: string | null;
    version: string | null;
    status: string | null;
  };
};

export async function searchStudioProject(
  projectId: string,
  q: string,
): Promise<{ hits: StudioSearchHit[]; query: string }> {
  const query = q.trim().toLowerCase();
  if (query.length < 1) return { hits: [], query: q };
  const hits: StudioSearchHit[] = [];
  const files = await listProjectFiles(projectId);
  for (const file of files) {
    if (file.path.toLowerCase().includes(query)) {
      hits.push({
        kind: "file",
        id: `file:${file.path}`,
        title: file.path,
        detail: "project file path",
        path: file.path,
      });
    } else if (file.contents.toLowerCase().includes(query)) {
      const line = file.contents.split(/\r?\n/).find((row) => row.toLowerCase().includes(query)) ?? "";
      hits.push({
        kind: "content",
        id: `content:${file.path}`,
        title: file.path,
        detail: line.trim().slice(0, 120),
        path: file.path,
      });
    }
  }
  const poolHits = await searchResources(q);
  for (const resource of poolHits.slice(0, 12)) {
    hits.push({
      kind: "resource",
      id: `res:${resource.pool}:${resource.id}`,
      title: resource.name,
      detail: `${resource.pool} · ${resource.id}@${resource.version}`,
      pool: resource.pool,
      version: resource.version,
    });
  }
  return { hits: hits.slice(0, 40), query: q };
}

async function listRecentActionEvidence(actionId: string | null, limit = 8): Promise<StudioQualitySnapshot["evidence"]> {
  const dir = path.join(platformRoot(), "evidence");
  let files: string[] = [];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const out: StudioQualitySnapshot["evidence"] = [];
  const sorted = files.filter((f) => f.endsWith(".json")).sort().reverse();
  for (const file of sorted) {
    if (out.length >= limit) break;
    const id = file.replace(/\.json$/, "");
    const record = await readEvidence(id);
    if (!record) continue;
    if (actionId && record.actionId !== actionId) continue;
    out.push({
      id: record.id,
      kind: "action",
      actionId: record.actionId,
      verified: record.verified,
      outcome: record.outcome,
      createdAt: record.createdAt,
    });
  }
  return out;
}

async function listRecentCompositionEvidence(limit = 5): Promise<StudioQualitySnapshot["evidence"]> {
  const dir = path.join(platformRoot(), "composition-evidence");
  let files: string[] = [];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const out: StudioQualitySnapshot["evidence"] = [];
  for (const file of files.filter((f) => f.endsWith(".json")).sort().reverse().slice(0, limit)) {
    const id = file.replace(/\.json$/, "");
    const record = await readCompositionEvidence(id);
    if (!record) continue;
    out.push({
      id: record.id,
      kind: "composition",
      actionId: null,
      verified: record.status === "succeeded",
      outcome: record.status,
      createdAt: record.createdAt,
    });
  }
  return out;
}

export async function getStudioQualitySnapshot(projectId: string): Promise<StudioQualitySnapshot | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const releases = await listReleases(projectId);
  const latest = releases[0] ?? null;
  const manifest = await readProjectResourceManifest(projectId);
  const attached = await listAttachedResources(projectId);
  const attachedMap = new Map(attached.map((row) => [`${row.pool}:${row.id}@${row.version}`, row]));

  const blockers: string[] = [];
  if (!latest) blockers.push("no_release_package");
  else if (!latest.readyToPublish) blockers.push("release_not_ready");
  if (latest && latest.guideline === "fail") blockers.push("guideline_fail");
  if (latest && !latest.verified) blockers.push("release_unverified");

  let deploymentStatus: string | null = null;
  if (project.publishedActionId) {
    deploymentStatus = await getActionDeployment(project.publishedActionId);
  }

  const evidence = [
    ...(await listRecentActionEvidence(project.publishedActionId, 8)),
    ...(await listRecentCompositionEvidence(4)),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (latest?.executionId) {
    const execution = await readExecution(latest.executionId);
    if (execution?.evidenceId) {
      const ev = await readEvidence(execution.evidenceId);
      if (ev && !evidence.some((row) => row.id === ev.id)) {
        evidence.unshift({
          id: ev.id,
          kind: "action",
          actionId: ev.actionId,
          verified: ev.verified,
          outcome: ev.outcome,
          createdAt: ev.createdAt,
        });
      }
    }
  }

  return {
    projectId,
    validation: {
      guideline: latest ? latest.guideline : "none",
      readyToPublish: Boolean(latest?.readyToPublish),
      verified: Boolean(latest?.verified),
      issues: blockers,
    },
    publishGate: {
      canPublish: blockers.length === 0 && Boolean(latest?.readyToPublish),
      blockers,
      releaseId: latest?.id ?? null,
    },
    evidence: evidence.slice(0, 12),
    versions: releases.map((release: ReleasePackage) => ({
      id: release.id,
      version: release.version,
      verified: release.verified,
      readyToPublish: release.readyToPublish,
      createdAt: release.createdAt,
    })),
    dependencies: manifest.resources.map((ref) => {
      const key = `${ref.pool}:${ref.id}@${ref.version}`;
      const hit = attachedMap.get(key);
      return {
        pool: ref.pool,
        id: ref.id,
        version: ref.version,
        name: hit?.name ?? ref.id,
        resolved: Boolean(hit),
      };
    }),
    deployments: {
      actionId: project.publishedActionId,
      version: project.publishedVersion,
      status: deploymentStatus,
    },
  };
}

export async function readEvidenceRecord(id: string): Promise<EvidenceRecord | null> {
  return readEvidence(id);
}
