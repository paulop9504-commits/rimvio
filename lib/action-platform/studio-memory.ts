/**
 * Per-project Studio rules and a short memory.
 * Stored next to project.json as studio-context.json, outside files/.
 * Secrets and chat transcripts are not kept. User rules stay when detection disagrees.
 */
import path from "node:path";
import { detectStudioExecution } from "@/lib/action-platform/studio-execution";
import { getProject, listProjectFiles } from "@/lib/action-platform/studio";
import { platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";

export const STUDIO_RULE_KINDS = [
  "language",
  "structure",
  "style",
  "naming",
  "api",
  "data",
  "test",
  "security",
  "forbidden",
  "dependency",
  "run",
] as const;

export type StudioRuleKind = (typeof STUDIO_RULE_KINDS)[number];
export type StudioRuleSource = "detected" | "user";

export type StudioRule = {
  id: string;
  kind: StudioRuleKind;
  text: string;
  source: StudioRuleSource;
};

export type StudioRevision = {
  at: string;
  summary: string;
};

export type StudioMemory = {
  purpose: string;
  stack: string[];
  modules: string[];
  decisions: string[];
  done: string[];
  unfinished: string[];
  knownErrors: string[];
  testCommands: string[];
  runCommands: string[];
  recentFiles: string[];
  currentTask: string;
  nextStep: string;
  revisions: StudioRevision[];
  /** Set when the user saves a purpose, including an empty one. */
  purposeLocked?: boolean;
};

export type StudioMismatch = {
  path: string;
  note: string;
};

export type StudioRuleConflict = {
  kind: StudioRuleKind;
  userRuleId: string;
  detectedRuleId: string;
  note: string;
};

export type StudioContext = {
  version: 1;
  projectId: string;
  rules: StudioRule[];
  memory: StudioMemory;
  mismatches: StudioMismatch[];
  conflicts: StudioRuleConflict[];
  updatedAt: string;
};

export type StudioContextView = StudioContext & { brief: string };

export type StudioUserPatch = {
  purpose?: string;
  nextStep?: string;
  rules?: Array<{ kind: string; text: string }>;
};

export type StudioTaskNote = {
  purpose: string;
  changedFiles: string[];
  status: string;
  error?: string | null;
};

export const STUDIO_USER_RULE_WINS = "사용자 규칙을 유지합니다. 정책을 바꾸지 않습니다.";
export const STUDIO_MISMATCH_NOTE = "기억한 경로가 현재 파일에 없습니다. 있는 파일로 다루지 않습니다.";

const RULE_CAP = 240;
const PURPOSE_CAP = 160;
const BRIEF_CAP = 1200;
const LIST_CAP = 8;
const MODULE_CAP = 12;

const KIND_LABEL: Record<StudioRuleKind, string> = {
  language: "언어",
  structure: "구조",
  style: "스타일",
  naming: "이름",
  api: "API",
  data: "데이터",
  test: "테스트",
  security: "보안",
  forbidden: "금지",
  dependency: "의존성",
  run: "실행",
};

const LABEL_KIND: Record<string, StudioRuleKind> = {
  언어: "language",
  language: "language",
  lang: "language",
  구조: "structure",
  structure: "structure",
  스타일: "style",
  style: "style",
  이름: "naming",
  네이밍: "naming",
  naming: "naming",
  api: "api",
  데이터: "data",
  data: "data",
  테스트: "test",
  test: "test",
  보안: "security",
  security: "security",
  금지: "forbidden",
  forbidden: "forbidden",
  의존성: "dependency",
  의존: "dependency",
  dependency: "dependency",
  dependencies: "dependency",
  실행: "run",
  run: "run",
};

type ProjectFile = { path: string; contents?: string };

type PackageJson = {
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  scripts?: Record<string, unknown>;
};

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : clean.slice(0, max).trim();
}

export function redactStudioText(text: string): string {
  const withoutKeys = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[redacted private key]",
  );
  return withoutKeys.replace(
    /((?:api[\s_-]*key|private[\s_-]*key|KEY|TOKEN|SECRET|PASSWORD)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
    "$1[redacted]",
  );
}

function isKind(value: unknown): value is StudioRuleKind {
  return typeof value === "string" && (STUDIO_RULE_KINDS as readonly string[]).includes(value);
}

function sameText(left: string, right: string): boolean {
  return left.replace(/\s+/g, " ").trim().toLowerCase() === right.replace(/\s+/g, " ").trim().toLowerCase();
}

function emptyMemory(): StudioMemory {
  return {
    purpose: "",
    stack: [],
    modules: [],
    decisions: [],
    done: [],
    unfinished: [],
    knownErrors: [],
    testCommands: [],
    runCommands: [],
    recentFiles: [],
    currentTask: "",
    nextStep: "",
    revisions: [],
  };
}

function contextFile(projectId: string): string {
  return path.join(platformRoot(), "projects", safeSegment(projectId), "studio-context.json");
}

function cleanPath(rel: string): string | null {
  const normalized = rel.replaceAll("\\", "/").trim();
  if (!normalized || normalized.includes("..") || normalized.startsWith("/") || /[A-Za-z]:/.test(normalized)) return null;
  if (normalized.split("/").some((part) => !part || part.startsWith("."))) return null;
  return normalized.slice(0, 160);
}

function uniqueStrings(values: string[], cap: number): string[] {
  const out: string[] = [];
  for (const value of values) {
    const text = clip(redactStudioText(value), 180);
    if (!text || out.includes(text)) continue;
    out.push(text);
    if (out.length >= cap) break;
  }
  return out;
}

function kindFromLabel(label: string): StudioRuleKind | null {
  return LABEL_KIND[label.trim().toLowerCase().replace(/[.。]$/, "")] ?? null;
}

function parsePackage(files: ProjectFile[]): PackageJson | null {
  const file = files.find((item) => item.path === "package.json");
  if (!file?.contents) return null;
  try {
    return JSON.parse(file.contents) as PackageJson;
  } catch {
    return null;
  }
}

function dependencyNames(pkg: PackageJson | null): string[] {
  if (!pkg) return [];
  return [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})].slice(0, 12);
}

function documentText(files: ProjectFile[]): string {
  const chunks: string[] = [];
  for (const file of files) {
    const base = file.path.split("/").pop()?.toLowerCase() ?? "";
    if ((base === "readme.md" || base === "guide.md") && file.contents) chunks.push(redactStudioText(file.contents));
  }
  return chunks.join("\n");
}

function languageRule(files: ProjectFile[], pkg: PackageJson | null): string {
  const names = dependencyNames(pkg);
  const typescript = names.includes("typescript") || files.some((file) => /\.tsx?$/.test(file.path));
  const profile = detectStudioExecution(files);
  if (typescript) return "TypeScript";
  if (profile.languages.includes("node") && profile.languages.includes("python")) return "JavaScript, Python";
  if (profile.languages.includes("python")) return "Python";
  if (profile.languages.includes("node")) return "JavaScript";
  if (profile.projectKind === "action") return "Action";
  return "실행 언어 없음";
}

function deriveStack(files: ProjectFile[], pkg: PackageJson | null): string[] {
  const profile = detectStudioExecution(files);
  const stack: string[] = [];
  if (profile.languages.includes("node")) stack.push("Node");
  if (profile.languages.includes("python")) stack.push("Python");
  if (languageRule(files, pkg) === "TypeScript") stack.push("TypeScript");
  for (const name of dependencyNames(pkg)) {
    if (stack.length >= LIST_CAP) break;
    if (!stack.includes(name)) stack.push(name);
  }
  return stack;
}

function deriveModules(files: ProjectFile[]): string[] {
  const dirs = new Set<string>();
  for (const file of files) {
    if (file.path.startsWith("node_modules/")) continue;
    const parts = file.path.split("/");
    if (parts.length > 1) dirs.add(parts.slice(0, -1).join("/"));
  }
  return [...dirs].slice(0, MODULE_CAP);
}

function extractDecisions(text: string): string[] {
  const found: string[] = [];
  for (const raw of text.split(/\n/)) {
    const match = raw.trim().match(/^(?:결정|decision)\s*[:：]\s*(.+)$/i);
    if (match?.[1]) found.push(clip(match[1], PURPOSE_CAP));
  }
  return found;
}

function purposeFromReadme(files: ProjectFile[]): string {
  const readme = files.find((file) => file.path.toLowerCase() === "readme.md");
  if (!readme?.contents) return "";
  for (const raw of redactStudioText(readme.contents).split(/\n/)) {
    const line = raw.trim().replace(/^#{1,3}\s*/, "");
    if (!line) continue;
    const labeled = line.match(/^([^:：]{1,24})\s*[:：]\s*/);
    if (labeled && kindFromLabel(labeled[1] ?? "")) continue;
    if (/^(?:결정|decision)\s*[:：]/i.test(line)) continue;
    return clip(line, PURPOSE_CAP);
  }
  return "";
}

export function extractStudioRules(files: ProjectFile[]): StudioRule[] {
  const rules: StudioRule[] = [];
  const seen = new Set<string>();
  const push = (kind: StudioRuleKind, text: string) => {
    const clipped = clip(redactStudioText(text), RULE_CAP);
    if (!clipped) return;
    const key = `${kind}:${clipped.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    const index = rules.filter((rule) => rule.kind === kind).length + 1;
    rules.push({ id: `detected-${kind}-${index}`, kind, text: clipped, source: "detected" });
  };

  const pkg = parsePackage(files);
  push("language", languageRule(files, pkg));
  const deps = dependencyNames(pkg);
  if (deps.length) push("dependency", deps.join(", "));
  const profile = detectStudioExecution(files);
  for (const command of profile.commands) {
    if (command.id === "test") push("test", command.command);
    else push("run", command.command);
  }
  const dirs = deriveModules(files);
  if (dirs.length) push("structure", dirs.join(", "));

  const docs = documentText(files);
  let section: StudioRuleKind | null = null;
  for (const raw of docs.split(/\n/)) {
    const line = raw.trim().replace(/^[-*]\s+/, "");
    if (!line) {
      section = null;
      continue;
    }
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      section = kindFromLabel(heading[1] ?? "");
      continue;
    }
    if (/^(?:결정|decision)\s*[:：]/i.test(line)) continue;
    const labeled = line.match(/^([^:：]{1,24})\s*[:：]\s*(.+)$/);
    if (labeled) {
      const kind = kindFromLabel(labeled[1] ?? "");
      if (kind && labeled[2]) push(kind, labeled[2]);
      section = null;
      continue;
    }
    if (section) push(section, line);
  }

  const action = files.find((file) => file.path === "action.json");
  if (action?.contents) {
    try {
      const parsed = JSON.parse(action.contents) as {
        name?: unknown;
        description?: unknown;
        runtimeRequirements?: { adapter?: unknown };
        dependencies?: unknown;
      };
      const name = typeof parsed.name === "string" ? parsed.name : "";
      const description = typeof parsed.description === "string" ? parsed.description : "";
      if (name || description) push("api", [name, description].filter(Boolean).join(" · "));
      if (typeof parsed.runtimeRequirements?.adapter === "string") {
        push("run", `Action 런타임 ${parsed.runtimeRequirements.adapter}`);
      }
      if (Array.isArray(parsed.dependencies)) {
        const names = parsed.dependencies.filter((item): item is string => typeof item === "string");
        if (names.length) push("dependency", names.join(", "));
      }
    } catch {
      /* action.json이 규칙으로 쓰이지 않습니다. */
    }
  }

  return rules.slice(0, 24);
}

function normalizeUserRules(rules: StudioRule[]): StudioRule[] {
  const out: StudioRule[] = [];
  for (const rule of rules) {
    if (rule.source !== "user" || !isKind(rule.kind)) continue;
    const text = clip(redactStudioText(rule.text), RULE_CAP);
    if (!text) continue;
    const index = out.filter((item) => item.kind === rule.kind).length + 1;
    out.push({
      id: rule.id.startsWith("user-") ? rule.id : `user-${rule.kind}-${index}`,
      kind: rule.kind,
      text,
      source: "user",
    });
    if (out.length >= 24) break;
  }
  return out;
}

function incomingUserRules(rules: Array<{ kind: string; text: string }>): StudioRule[] {
  const out: StudioRule[] = [];
  for (const rule of rules) {
    if (!isKind(rule.kind)) continue;
    const text = clip(redactStudioText(rule.text), RULE_CAP);
    if (!text) continue;
    const index = out.filter((item) => item.kind === rule.kind).length + 1;
    out.push({ id: `user-${rule.kind}-${index}`, kind: rule.kind, text, source: "user" });
    if (out.length >= 24) break;
  }
  return out;
}

function asStringList(value: unknown, cap: number): string[] {
  if (!Array.isArray(value)) return [];
  return uniqueStrings(value.filter((item): item is string => typeof item === "string"), cap);
}

function asPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const cleaned = cleanPath(item);
    if (!cleaned || out.includes(cleaned)) continue;
    out.push(cleaned);
    if (out.length >= LIST_CAP) break;
  }
  return out;
}

function normalizeMemory(value: unknown): StudioMemory {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const revisions: StudioRevision[] = [];
  if (Array.isArray(record.revisions)) {
    for (const item of record.revisions) {
      if (!item || typeof item !== "object") continue;
      const summary = clip(redactStudioText(String((item as { summary?: unknown }).summary ?? "")), 180);
      const at = typeof (item as { at?: unknown }).at === "string" ? (item as { at: string }).at.slice(0, 40) : "";
      if (!summary || !at) continue;
      revisions.push({ at, summary });
      if (revisions.length >= LIST_CAP) break;
    }
  }
  return {
    purpose: clip(redactStudioText(typeof record.purpose === "string" ? record.purpose : ""), PURPOSE_CAP),
    stack: asStringList(record.stack, LIST_CAP),
    modules: asPaths(record.modules),
    decisions: asStringList(record.decisions, LIST_CAP),
    done: asStringList(record.done, LIST_CAP),
    unfinished: asStringList(record.unfinished, LIST_CAP),
    knownErrors: asStringList(record.knownErrors, LIST_CAP),
    testCommands: asStringList(record.testCommands, LIST_CAP),
    runCommands: asStringList(record.runCommands, LIST_CAP),
    recentFiles: asPaths(record.recentFiles),
    currentTask: clip(redactStudioText(typeof record.currentTask === "string" ? record.currentTask : ""), PURPOSE_CAP),
    nextStep: clip(redactStudioText(typeof record.nextStep === "string" ? record.nextStep : ""), RULE_CAP),
    revisions,
    purposeLocked: record.purposeLocked === true,
  };
}

function normalizeStored(projectId: string, value: unknown): StudioContext | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const rules: StudioRule[] = [];
  if (Array.isArray(record.rules)) {
    for (const item of record.rules) {
      if (!item || typeof item !== "object") continue;
      const kind = (item as { kind?: unknown }).kind;
      const text = (item as { text?: unknown }).text;
      const source = (item as { source?: unknown }).source;
      if (!isKind(kind) || typeof text !== "string" || (source !== "user" && source !== "detected")) continue;
      const clipped = clip(redactStudioText(text), RULE_CAP);
      if (!clipped) continue;
      const id = typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id.slice(0, 80) : `${source}-${kind}`;
      rules.push({ id, kind, text: clipped, source });
    }
  }
  const mismatches: StudioMismatch[] = [];
  if (Array.isArray(record.mismatches)) {
    for (const item of record.mismatches) {
      if (!item || typeof item !== "object") continue;
      const rel = cleanPath(String((item as { path?: unknown }).path ?? ""));
      if (!rel) continue;
      mismatches.push({ path: rel, note: STUDIO_MISMATCH_NOTE });
      if (mismatches.length >= LIST_CAP) break;
    }
  }
  return {
    version: 1,
    projectId,
    rules,
    memory: normalizeMemory(record.memory),
    mismatches,
    conflicts: [],
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

function stillThere(files: ProjectFile[], rel: string): boolean {
  if (files.some((file) => file.path === rel)) return true;
  const base = rel.split("/").pop() ?? rel;
  if (base.includes(".")) return false;
  return files.some((file) => file.path.startsWith(`${rel}/`));
}

function assemble(projectId: string, files: ProjectFile[], previous: StudioContext | null): StudioContext {
  const prior = previous ?? {
    version: 1 as const,
    projectId,
    rules: [],
    memory: emptyMemory(),
    mismatches: [],
    conflicts: [],
    updatedAt: new Date().toISOString(),
  };
  const userRules = normalizeUserRules(prior.rules.filter((rule) => rule.source === "user"));
  const detected = extractStudioRules(files);
  const keptDetected = detected.filter(
    (rule) => !userRules.some((user) => user.kind === rule.kind && sameText(user.text, rule.text)),
  );
  const rules = [...userRules, ...keptDetected];
  const conflicts: StudioRuleConflict[] = [];
  for (const user of userRules) {
    for (const rule of keptDetected) {
      if (rule.kind !== user.kind || sameText(rule.text, user.text)) continue;
      conflicts.push({
        kind: user.kind,
        userRuleId: user.id,
        detectedRuleId: rule.id,
        note: STUDIO_USER_RULE_WINS,
      });
      if (conflicts.length >= LIST_CAP) break;
    }
    if (conflicts.length >= LIST_CAP) break;
  }

  const pkg = parsePackage(files);
  const profile = detectStudioExecution(files);
  const recentFiles: string[] = [];
  const mismatches: StudioMismatch[] = [];
  const seenMismatch = new Set<string>();
  const markMissing = (rel: string) => {
    const cleaned = cleanPath(rel);
    if (!cleaned || seenMismatch.has(cleaned) || stillThere(files, cleaned)) return;
    seenMismatch.add(cleaned);
    if (mismatches.length >= LIST_CAP) return;
    mismatches.push({ path: cleaned, note: STUDIO_MISMATCH_NOTE });
  };
  for (const rel of prior.memory.recentFiles) {
    if (files.some((file) => file.path === rel)) recentFiles.push(rel);
    else markMissing(rel);
  }
  for (const rel of prior.memory.modules) markMissing(rel);
  for (const mismatch of prior.mismatches) markMissing(mismatch.path);

  const docs = documentText(files);
  const memory: StudioMemory = {
    purpose: prior.memory.purposeLocked ? prior.memory.purpose : prior.memory.purpose || purposeFromReadme(files),
    purposeLocked: prior.memory.purposeLocked === true,
    stack: deriveStack(files, pkg),
    modules: deriveModules(files),
    decisions: uniqueStrings([...prior.memory.decisions, ...extractDecisions(docs)], LIST_CAP),
    done: uniqueStrings(prior.memory.done, LIST_CAP),
    unfinished: uniqueStrings(prior.memory.unfinished, LIST_CAP),
    knownErrors: uniqueStrings(prior.memory.knownErrors, LIST_CAP),
    testCommands: profile.commands.filter((command) => command.id === "test").map((command) => command.command).slice(0, LIST_CAP),
    runCommands: profile.commands.filter((command) => command.id !== "test").map((command) => command.command).slice(0, LIST_CAP),
    recentFiles: recentFiles.slice(0, LIST_CAP),
    currentTask: clip(prior.memory.currentTask, PURPOSE_CAP),
    nextStep: clip(prior.memory.nextStep, RULE_CAP),
    revisions: prior.memory.revisions.slice(0, LIST_CAP).map((revision) => ({
      at: revision.at,
      summary: clip(redactStudioText(revision.summary), 180),
    })),
  };

  return {
    version: 1,
    projectId,
    rules,
    memory,
    mismatches,
    conflicts,
    updatedAt: new Date().toISOString(),
  };
}

export function buildStudioBrief(context: Pick<StudioContext, "rules" | "memory" | "mismatches" | "conflicts">): string {
  const required: string[] = ["프로젝트 규칙"];
  for (const rule of context.rules.filter((item) => item.source === "user")) {
    required.push(`[사용자] ${KIND_LABEL[rule.kind]}: ${rule.text}`);
  }
  if (context.conflicts.length) required.push(STUDIO_USER_RULE_WINS);
  if (context.memory.purpose) required.push(`목적: ${context.memory.purpose}`);
  if (context.memory.nextStep) required.push(`다음: ${context.memory.nextStep}`);
  if (context.memory.currentTask) required.push(`현재 작업: ${context.memory.currentTask}`);
  if (context.memory.recentFiles.length) required.push(`현재 파일: ${context.memory.recentFiles.join(", ")}`);
  for (const mismatch of context.mismatches) required.push(`불일치: ${mismatch.path}는 현재 파일이 아닙니다.`);

  const optional: string[] = [];
  for (const rule of context.rules.filter((item) => item.source === "detected")) {
    optional.push(`[감지] ${KIND_LABEL[rule.kind]}: ${rule.text}`);
  }
  if (context.memory.stack.length) optional.push(`스택: ${context.memory.stack.join(", ")}`);
  if (context.memory.modules.length) optional.push(`모듈: ${context.memory.modules.join(", ")}`);
  if (context.memory.testCommands.length) optional.push(`테스트: ${context.memory.testCommands.join(" · ")}`);
  if (context.memory.runCommands.length) optional.push(`실행: ${context.memory.runCommands.join(" · ")}`);
  if (context.memory.knownErrors.length) optional.push(`오류: ${context.memory.knownErrors[0]}`);
  const revision = context.memory.revisions[0];
  if (revision) optional.push(`기록: ${revision.summary}`);

  let text = required.join("\n");
  for (const line of optional) {
    if (text.length + 1 + line.length > BRIEF_CAP) continue;
    text = `${text}\n${line}`;
  }
  return text.length <= BRIEF_CAP ? text : text.slice(0, BRIEF_CAP);
}

function present(context: StudioContext): StudioContextView {
  return { ...context, brief: buildStudioBrief(context) };
}

async function requireProject(projectId: string): Promise<void> {
  safeSegment(projectId);
  const project = await getProject(projectId);
  if (!project) throw new Error("프로젝트가 없습니다.");
}

async function readStored(projectId: string): Promise<StudioContext | null> {
  const raw = await readJson<unknown>(contextFile(projectId));
  return raw ? normalizeStored(projectId, raw) : null;
}

async function commit(projectId: string, previous: StudioContext | null): Promise<StudioContextView> {
  await requireProject(projectId);
  const files = await listProjectFiles(projectId);
  const context = assemble(projectId, files, previous);
  await writeJson(contextFile(projectId), context);
  return present(context);
}

export function readStudioUserPatch(body: unknown): StudioUserPatch | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const patch: StudioUserPatch = {};
  if (typeof record.purpose === "string") patch.purpose = record.purpose;
  if (typeof record.nextStep === "string") patch.nextStep = record.nextStep;
  if (record.rules !== undefined) {
    if (!Array.isArray(record.rules)) return null;
    patch.rules = [];
    for (const item of record.rules) {
      if (!item || typeof item !== "object") continue;
      const kind = (item as { kind?: unknown }).kind;
      const text = (item as { text?: unknown }).text;
      if (typeof kind === "string" && typeof text === "string") patch.rules.push({ kind, text });
    }
  }
  return patch;
}

export async function refreshStudioContext(projectId: string): Promise<StudioContextView> {
  await requireProject(projectId);
  return commit(projectId, await readStored(projectId));
}

export async function studioAgentBrief(projectId: string): Promise<string> {
  const view = await refreshStudioContext(projectId);
  return view.brief;
}

export async function applyStudioUserPatch(projectId: string, patch: StudioUserPatch): Promise<StudioContextView> {
  await requireProject(projectId);
  const previous = (await readStored(projectId)) ?? {
    version: 1 as const,
    projectId,
    rules: [],
    memory: emptyMemory(),
    mismatches: [],
    conflicts: [],
    updatedAt: new Date().toISOString(),
  };
  if (patch.purpose !== undefined) {
    previous.memory.purpose = clip(redactStudioText(patch.purpose), PURPOSE_CAP);
    previous.memory.purposeLocked = true;
  }
  if (patch.nextStep !== undefined) previous.memory.nextStep = clip(redactStudioText(patch.nextStep), RULE_CAP);
  if (patch.rules) {
    previous.rules = [...incomingUserRules(patch.rules), ...previous.rules.filter((rule) => rule.source === "detected")];
  }
  return commit(projectId, previous);
}

function statusLabel(status: string): string {
  if (status === "completed") return "완료";
  if (status === "failed") return "실패";
  if (status === "cancelled") return "중단";
  if (status === "waiting_approval") return "승인 대기";
  return "기록";
}

export async function noteStudioTask(projectId: string, note: StudioTaskNote): Promise<StudioContextView> {
  await requireProject(projectId);
  const previous = (await readStored(projectId)) ?? {
    version: 1 as const,
    projectId,
    rules: [],
    memory: emptyMemory(),
    mismatches: [],
    conflicts: [],
    updatedAt: new Date().toISOString(),
  };
  const purpose = clip(redactStudioText(note.purpose ?? ""), PURPOSE_CAP);
  const changed = asPaths(note.changedFiles);
  const error = note.error ? clip(redactStudioText(note.error.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ""), 200) : "";
  if (!previous.memory.purposeLocked && !previous.memory.purpose && purpose) previous.memory.purpose = purpose;
  if (purpose) previous.memory.currentTask = purpose;
  previous.memory.recentFiles = asPaths([...changed, ...previous.memory.recentFiles]);
  const summary = clip(
    [statusLabel(note.status), changed.length ? changed.slice(0, 4).join(", ") : "파일 변경 없음", error].filter(Boolean).join(" · "),
    180,
  );
  previous.memory.revisions = [{ at: new Date().toISOString(), summary }, ...previous.memory.revisions].slice(0, LIST_CAP);
  if (note.status === "completed") previous.memory.done = uniqueStrings([summary, ...previous.memory.done], LIST_CAP);
  else previous.memory.unfinished = uniqueStrings([summary, ...previous.memory.unfinished], LIST_CAP);
  if (error && note.status !== "completed") {
    previous.memory.knownErrors = uniqueStrings([error, ...previous.memory.knownErrors], LIST_CAP);
  }
  return commit(projectId, previous);
}
