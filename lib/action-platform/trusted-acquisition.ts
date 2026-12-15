/**
 * Phase 2.7 acquisition on the existing Hub release path.
 * Publishing a package does not complete the user's task and does not run OS code.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildPaintActionPackage, buildRegisteredDrawingPackage, runActionPackageTest, validateActionPackage } from "@/lib/action-platform/action-package";
import {
  acceptCreatorPlan,
  creatorDocumentHasChecks,
  isCreatorRegisteredSubject,
  isSpecificPlanPhrase,
  rasterizePlanToBmp,
  registeredPlanColorConflict,
  type StoredDrawingPlan,
} from "@/lib/action-platform/drawing-plan";
import { verifyPaintRegionColors } from "@/lib/action-platform/windows-ui-interact";
import { publishLocalHubReleasePackage, getLocalHubEntry, listLocalHubActions, shouldIncludeLocalHub } from "@/lib/action-platform/hybrid/local-hub";
import { DESKTOP_PAINT_DRAW_ACTION_ID } from "@/lib/action-platform/hub-packages/desktop-paint-draw";
import { matchUtteranceToExecutor } from "@/lib/action-platform/trusted-executor-registry";
import type { ProductAgentRun } from "@/lib/action-platform/types";

type HitLike = { action: { id: string; metadata?: { discoverySynonyms?: string[] } } };

function subjectFromDrawId(actionId: string): string | null {
  const prefix = "desktop.paint.draw_";
  if (!actionId.startsWith(prefix)) return null;
  return actionId.slice(prefix.length);
}

export function creatorRegisteredHits<T extends HitLike>(utterance: string, hits: T[]): T[] {
  if (!/그림판|mspaint|\bpaint\b/i.test(utterance)) return [];
  const text = utterance.toLowerCase();
  return hits.filter((hit) => {
    const subject = subjectFromDrawId(hit.action.id);
    if (!subject || !isCreatorRegisteredSubject(subject)) return false;
    const phrases = hit.action.metadata?.discoverySynonyms ?? [];
    return phrases.some((phrase) => isSpecificPlanPhrase(phrase) && text.includes(phrase.trim().toLowerCase()));
  });
}

const BAKED_SUBJECTS = new Set(["rocket", "car", "star"]);

export function needsSubjectPackage(utterance: string, hits: HitLike[]): boolean {
  const match = matchUtteranceToExecutor(utterance);
  if (match.unsupportedSubject) return false;
  if (match.compatibility !== "compatible" || !match.subject) return false;
  if (BAKED_SUBJECTS.has(match.subject) && hits.some((hit) => hit.action.id === DESKTOP_PAINT_DRAW_ACTION_ID)) {
    return false;
  }
  return !hits.some((hit) => hit.action.id === `desktop.paint.draw_${match.subject}`);
}

export function shouldAttemptAcquisition(utterance: string, hits: HitLike[]): boolean {
  if (creatorRegisteredHits(utterance, hits).length === 1) return false;
  const match = matchUtteranceToExecutor(utterance);
  if (match.unsupportedSubject || match.compatibility === "partially_compatible") return true;
  if (hits.length === 0) return true;
  return needsSubjectPackage(utterance, hits);
}

export function preferTrustedHits<T extends HitLike>(utterance: string, hits: T[]): T[] {
  const match = matchUtteranceToExecutor(utterance);
  const creators = creatorRegisteredHits(utterance, hits);
  if (!match.subject) {
    if (creators.length === 1) return creators;
    if (creators.length > 1 || match.unsupportedSubject) return [];
    if (/그림판|mspaint|\bpaint\b/i.test(utterance)) return [];
    return hits;
  }
  const exact = hits.filter((hit) => hit.action.id === `desktop.paint.draw_${match.subject}`);
  if (exact.length > 0) return exact;
  if (BAKED_SUBJECTS.has(match.subject)) {
    const generic = hits.filter((hit) => hit.action.id === DESKTOP_PAINT_DRAW_ACTION_ID);
    if (generic.length > 0) return generic;
  }
  if (match.compatibility === "compatible") {
    return hits.filter(
      (hit) => hit.action.id !== DESKTOP_PAINT_DRAW_ACTION_ID && !hit.action.id.startsWith("desktop.paint.draw_"),
    );
  }
  return hits;
}

export type TrustedAcquisition = NonNullable<ProductAgentRun["trustedAcquisition"]>;

/** Rewrite plan.json when a published creator plan's strokes differ. Same package version. */
export async function syncPublishedDrawingPlan(
  utterance: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const match = matchUtteranceToExecutor(utterance);
  const compilerSubject =
    match.compatibility === "compatible" &&
    (match.subject === "spaceship" || match.subject === "building" || match.subject === "shape")
      ? match.subject
      : null;
  if (!compilerSubject) return guardRegisteredCreatorPlan(utterance);
  if (!shouldIncludeLocalHub()) return { ok: true };
  let pkg;
  try {
    pkg = buildPaintActionPackage(compilerSubject, "red", utterance);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "그림 계획을 만들지 못했습니다." };
  }
  const existing = await getLocalHubEntry(pkg.manifest.id);
  if (!existing || existing.deployment !== "published" || existing.interpreter !== "windows_pointer_v1") return { ok: true };
  const planPath = path.join(existing.path, "plan.json");
  let currentStrokes = "";
  try {
    const stored = JSON.parse(await readFile(planPath, "utf8")) as { strokes?: string };
    currentStrokes = typeof stored.strokes === "string" ? stored.strokes : "";
  } catch {
    currentStrokes = "";
  }
  if (currentStrokes === pkg.plan.strokes) return { ok: true };
  const gate = validateActionPackage(pkg);
  if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
  await writeFile(planPath, `${JSON.stringify(pkg.plan, null, 2)}\n`, "utf8");
  return { ok: true };
}

async function guardRegisteredCreatorPlan(utterance: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!/그림판|mspaint|\bpaint\b/i.test(utterance)) return { ok: true };
  if (!shouldIncludeLocalHub()) return { ok: true };
  const entries = await listLocalHubActions();
  const matched: StoredDrawingPlan[] = [];
  for (const entry of entries) {
    if (entry.deployment !== "published" || entry.interpreter !== "windows_pointer_v1") continue;
    const subject = subjectFromDrawId(entry.actionId);
    if (!subject || !isCreatorRegisteredSubject(subject)) continue;
    try {
      const stored = JSON.parse(await readFile(path.join(entry.path, "plan.json"), "utf8")) as StoredDrawingPlan;
      const triggers = Array.isArray(stored.triggers) ? stored.triggers : [];
      const hit = triggers.some(
        (phrase) => typeof phrase === "string" && isSpecificPlanPhrase(phrase) && utterance.toLowerCase().includes(phrase.trim().toLowerCase()),
      );
      if (hit) matched.push(stored);
    } catch {
      continue;
    }
  }
  if (matched.length > 1) {
    return { ok: false, reason: "등록된 그림 계획이 둘 이상입니다. 어느 쪽도 그리지 않았습니다." };
  }
  if (matched.length === 0) return { ok: true };
  const conflict = registeredPlanColorConflict(matched[0]!, utterance);
  if (conflict) return { ok: false, reason: conflict };
  return { ok: true };
}

/** Register a creator plan.json. Publishing does not draw and does not finish the task. */
export async function registerCreatorDrawingPlan(
  raw: unknown,
): Promise<{ ok: true; actionId: string; taskCompleted: false } | { ok: false; reason: string; taskCompleted: false }> {
  const accepted = acceptCreatorPlan(raw);
  if (!accepted.ok) return { ok: false, reason: accepted.reason, taskCompleted: false };
  if (creatorDocumentHasChecks(raw)) {
    const raster = verifyPaintRegionColors(rasterizePlanToBmp(accepted.plan), accepted.plan.regions);
    if (!raster.passed) {
      return { ok: false, reason: "검증 칸의 색이 맞지 않아 등록하지 않았습니다.", taskCompleted: false };
    }
  }
  if (!shouldIncludeLocalHub()) {
    return { ok: false, reason: "Local Hub가 꺼져 있어 계획을 등록하지 않았습니다.", taskCompleted: false };
  }
  const pkg = buildRegisteredDrawingPackage(accepted.plan);
  const test = runActionPackageTest(pkg);
  if (!test.passed || test.taskCompleted !== false) {
    return { ok: false, reason: test.details.join("; "), taskCompleted: false };
  }
  try {
    await publishLocalHubReleasePackage({
      manifest: pkg.manifest,
      bundleFiles: [
        { path: "action.json", contents: JSON.stringify(pkg.manifest) },
        { path: "handler.json", contents: JSON.stringify(pkg.handler) },
        { path: "plan.json", contents: JSON.stringify(pkg.plan) },
        { path: "test.json", contents: JSON.stringify(pkg.test) },
      ],
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "계획을 등록하지 못했습니다.", taskCompleted: false };
  }
  return { ok: true, actionId: pkg.manifest.id, taskCompleted: false };
}

export async function tryTrustedAcquisition(utterance: string): Promise<TrustedAcquisition> {
  const match = matchUtteranceToExecutor(utterance);
  if (match.compatibility !== "compatible" || !match.executorId || !match.subject) {
    return {
      decision: "gap",
      executorId: match.executorId,
      actionId: null,
      packageState: "rejected",
      taskCompleted: false,
      message: match.reason,
      liveAssertions: "not_run",
    };
  }
  if (!shouldIncludeLocalHub()) {
    return {
      decision: "rejected",
      executorId: match.executorId,
      actionId: null,
      packageState: "rejected",
      taskCompleted: false,
      message: "Local Hub가 꺼져 있어 패키지를 등록하지 않았습니다.",
      liveAssertions: "not_run",
    };
  }
  let pkg;
  try {
    pkg = buildPaintActionPackage(match.subject, "red", utterance);
  } catch (error) {
    return {
      decision: "rejected",
      executorId: match.executorId,
      actionId: null,
      packageState: "rejected",
      taskCompleted: false,
      message: error instanceof Error ? error.message : "그림 계획을 만들지 못했습니다.",
      liveAssertions: "not_run",
    };
  }
  const test = runActionPackageTest(pkg);
  if (!test.passed) {
    return {
      decision: "rejected",
      executorId: match.executorId,
      actionId: pkg.manifest.id,
      packageState: "rejected",
      taskCompleted: false,
      message: test.details.join("; "),
      liveAssertions: "not_run",
    };
  }
  const existing = await getLocalHubEntry(pkg.manifest.id);
  if (existing?.deployment === "published" && existing.interpreter === "windows_pointer_v1") {
    return {
      decision: "already_published",
      executorId: match.executorId,
      actionId: pkg.manifest.id,
      packageState: "published",
      taskCompleted: false,
      message: `이미 등록된 ${pkg.manifest.id} 를 사용합니다. 패키지 등록은 작업 완료가 아닙니다.`,
      liveAssertions: "not_run",
    };
  }
  if (existing && existing.version !== pkg.manifest.version) {
    return {
      decision: "rejected",
      executorId: match.executorId,
      actionId: pkg.manifest.id,
      packageState: "version_conflict",
      taskCompleted: false,
      message: `버전 충돌 ${existing.version}. 기존 검증을 물려받지 않아 덮어쓰지 않았습니다.`,
      liveAssertions: "not_run",
    };
  }
  const gate = validateActionPackage(pkg);
  if (!gate.ok) {
    return {
      decision: "rejected",
      executorId: match.executorId,
      actionId: pkg.manifest.id,
      packageState: "rejected",
      taskCompleted: false,
      message: gate.errors.join("; "),
      liveAssertions: "not_run",
    };
  }
  await publishLocalHubReleasePackage({
    manifest: pkg.manifest,
    bundleFiles: [
      { path: "action.json", contents: JSON.stringify(pkg.manifest) },
      { path: "handler.json", contents: JSON.stringify(pkg.handler) },
      { path: "plan.json", contents: JSON.stringify(pkg.plan) },
      { path: "test.json", contents: JSON.stringify(pkg.test) },
    ],
  });
  return {
    decision: "published",
    executorId: match.executorId,
    actionId: pkg.manifest.id,
    packageState: "published",
    taskCompleted: false,
    message: `${pkg.manifest.id} 를 Local Hub에 등록했습니다. 실제 그림 작업은 이후 Runtime이 수행합니다.`,
    liveAssertions: "not_run",
  };
}
