import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { publishReleasePackage } from "@/lib/action-platform/release-package";
import { executeAction } from "@/lib/action-platform/runtime";
import {
  ensureDir,
  listChildDirs,
  newId,
  platformRoot,
  readJson,
  removeDir,
  safeRelativeFile,
  safeSegment,
  writeJson,
} from "@/lib/action-platform/store";
import type {
  ActionManifest,
  CodingAgentResult,
  ExecutionRecord,
  ReleasePackage,
  StudioProject,
} from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

function projectDir(id: string): string {
  return path.join(platformRoot(), "projects", safeSegment(id));
}

function filesDir(id: string): string {
  return path.join(projectDir(id), "files");
}

async function loadProject(id: string): Promise<StudioProject | null> {
  return readJson<StudioProject>(path.join(projectDir(id), "project.json"));
}

async function saveProject(project: StudioProject): Promise<void> {
  await writeJson(path.join(projectDir(project.id), "project.json"), project);
}

export async function createProject(name: string): Promise<StudioProject> {
  const project: StudioProject = {
    id: newId("prj"),
    name: name.trim() || "새 Action",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedActionId: null,
    publishedVersion: null,
  };
  await ensureDir(filesDir(project.id));
  await saveProject(project);
  return project;
}

export async function listProjects(): Promise<StudioProject[]> {
  const ids = await listChildDirs(path.join(platformRoot(), "projects"));
  const projects: StudioProject[] = [];
  for (const id of ids) {
    const project = await loadProject(id);
    if (project) projects.push(project);
  }
  return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(id: string): Promise<StudioProject | null> {
  return loadProject(id);
}

async function walkFiles(root: string, prefix = ""): Promise<Array<{ path: string; contents: string }>> {
  let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }> = [];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: Array<{ path: string; contents: string }> = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(root, entry.name);
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(abs, rel)));
      continue;
    }
    if (!entry.isFile()) continue;
    let safe: string;
    try {
      safe = safeRelativeFile(rel);
    } catch {
      continue;
    }
    const contents = await readFile(abs, "utf8");
    files.push({ path: safe, contents });
  }
  return files;
}

export async function listProjectFiles(id: string): Promise<Array<{ path: string; contents: string }>> {
  const files = await walkFiles(filesDir(id));
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function writeProjectFile(id: string, rel: string, contents: string): Promise<void> {
  const safe = safeRelativeFile(rel);
  if (contents.length > 200_000) throw new Error("파일이 너무 큽니다.");
  const abs = path.join(filesDir(id), ...safe.split("/"));
  await ensureDir(path.dirname(abs));
  await writeFile(abs, contents, "utf8");
  const project = await loadProject(id);
  if (!project) throw new Error("프로젝트가 없습니다.");
  project.updatedAt = new Date().toISOString();
  await saveProject(project);
}

export async function deleteProjectFile(id: string, rel: string): Promise<void> {
  const safe = safeRelativeFile(rel);
  const root = path.resolve(filesDir(id));
  const abs = path.resolve(root, ...safe.split("/"));
  const relative = path.relative(root, abs);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("허용되지 않는 파일 경로입니다.");
  }
  await unlink(abs);
  const project = await loadProject(id);
  if (!project) throw new Error("프로젝트가 없습니다.");
  project.updatedAt = new Date().toISOString();
  await saveProject(project);
}

export async function deleteProject(id: string, confirm: string): Promise<void> {
  if (confirm !== "delete-project") throw new Error("프로젝트 삭제에는 확인이 필요합니다.");
  await removeDir(projectDir(id));
}

async function readManifest(projectId: string): Promise<{ manifest: ActionManifest | null; errors: string[]; handler: string }> {
  const files = await listProjectFiles(projectId);
  const actionFile = files.find((file) => file.path === "action.json");
  const handler = files.find((file) => file.path === "handler.ts")?.contents ?? "";
  if (!actionFile) return { manifest: null, errors: ["action.json이 없습니다."], handler };
  try {
    const parsed = validateActionManifest(JSON.parse(actionFile.contents) as unknown);
    return parsed.ok
      ? { manifest: parsed.manifest, errors: [], handler }
      : { manifest: null, errors: parsed.errors, handler };
  } catch {
    return { manifest: null, errors: ["action.json 파싱에 실패했습니다."], handler };
  }
}

export async function inspectProject(projectId: string): Promise<{
  guideline: { passed: boolean; issues: string[] };
  execution: ExecutionRecord | null;
}> {
  const loaded = await readManifest(projectId);
  if (!loaded.manifest) {
    return { guideline: { passed: false, issues: loaded.errors }, execution: null };
  }
  const issues = guidelineIssues(loaded.manifest, loaded.handler);
  if (issues.length > 0) return { guideline: { passed: false, issues }, execution: null };
  const execution = await executeAction(loaded.manifest, loaded.manifest.metadata.testInput, {
    actorId: "studio",
    recordUsage: false,
  });
  return { guideline: { passed: true, issues: [] }, execution };
}

export async function runCodingAgent(projectId: string, utterance: string): Promise<CodingAgentResult> {
  const project = await loadProject(projectId);
  if (!project) throw new Error("프로젝트가 없습니다.");
  const { runCodingAgentViaOrchestrator } = await import("@/lib/action-platform/coding-agent");
  const result = await runCodingAgentViaOrchestrator(projectId, utterance);
  return {
    projectId: result.projectId,
    status: result.status,
    phases: result.phases,
    changes: result.changes,
    guideline: result.guideline,
    execution: result.execution,
    releaseId: result.releaseId,
    message: result.message,
  };
}

export async function listReleases(projectId: string): Promise<ReleasePackage[]> {
  const dir = path.join(projectDir(projectId), "releases");
  let files: string[] = [];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const releases: ReleasePackage[] = [];
  for (const file of files) {
    const release = await readJson<ReleasePackage>(path.join(dir, file));
    if (release) releases.push(release);
  }
  releases.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return releases;
}

export async function latestRelease(projectId: string): Promise<ReleasePackage | null> {
  const releases = await listReleases(projectId);
  return releases[0] ?? null;
}

async function prepareVerifiedRelease(projectId: string): Promise<ReleasePackage> {
  const loaded = await readManifest(projectId);
  if (!loaded.manifest) throw new Error(loaded.errors.join("; "));
  const issues = guidelineIssues(loaded.manifest, loaded.handler);
  if (issues.length > 0) throw new Error(issues.join("; "));
  const execution = await executeAction(loaded.manifest, loaded.manifest.metadata.testInput, {
    actorId: "studio",
    recordUsage: false,
  });
  if (!execution.verified) throw new Error("검증을 통과하지 못해 게시 패키지를 만들지 않았습니다.");
  const files = await listProjectFiles(projectId);
  const release: ReleasePackage = {
    id: newId("rel"),
    projectId,
    actionId: loaded.manifest.id,
    version: loaded.manifest.version,
    createdAt: new Date().toISOString(),
    verified: true,
    files: files.map((file) => file.path),
    guideline: "pass",
    executionId: execution.id,
    readyToPublish: true,
  };
  const releaseDir = path.join(platformRoot(), "projects", safeSegment(projectId), "releases");
  await ensureDir(releaseDir);
  await writeJson(path.join(releaseDir, `${release.id}.json`), release);
  return release;
}

export async function publishProject(projectId: string, approvePublish: boolean): Promise<StudioProject> {
  if (!approvePublish) throw new Error("Hub 배포에는 승인이 필요합니다.");
  const project = await loadProject(projectId);
  if (!project) throw new Error("프로젝트가 없습니다.");
  let release = await latestRelease(projectId);
  if (!release?.readyToPublish) release = await prepareVerifiedRelease(projectId);
  const loaded = await readManifest(projectId);
  if (!loaded.manifest) throw new Error(loaded.errors.join("; "));
  const issues = guidelineIssues(loaded.manifest, loaded.handler);
  if (issues.length > 0) throw new Error(issues.join("; "));
  const { packageFileRejected } = await import("@/lib/action-platform/action-package");
  const bundleFiles = (await listProjectFiles(projectId)).filter(
    (file) => packageFileRejected(file.path, file.contents) === null,
  );
  // Install Manifest + allowlisted Runtime handler first so invoke_registered can verify.
  await publishReleasePackage({
    manifest: loaded.manifest,
    release,
    bundleFiles,
  });
  const execution = await executeAction(loaded.manifest, loaded.manifest.metadata.testInput, {
    actorId: "studio",
    recordUsage: false,
  });
  if (!execution.verified) {
    const { setActionDeployment } = await import("@/lib/action-platform/registry");
    await setActionDeployment(loaded.manifest.id, "disabled");
    throw new Error("배포 직후 검증에 실패했습니다. Action을 비활성화했습니다.");
  }
  project.publishedActionId = loaded.manifest.id;
  project.publishedVersion = loaded.manifest.version;
  project.updatedAt = new Date().toISOString();
  await saveProject(project);
  return project;
}
