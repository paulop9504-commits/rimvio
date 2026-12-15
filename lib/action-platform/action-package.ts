/**
 * Action package contract: action manifest + handler link + plan data + test.
 * The plan is data. It is not code, and it is not executed unless it matches
 * the trusted planner for a registered executor.
 */
import { planMouseStrokes, type BakedPaintSubject } from "@/lib/action-platform/windows-paint";
import { buildDesktopPaintDrawManifest } from "@/lib/action-platform/hub-packages/desktop-paint-draw";
import {
  buildBuildingPlan,
  buildShapePlan,
  buildSpaceshipPlan,
  isCreatorRegisteredSubject,
  isSpecificPlanPhrase,
  validateStoredDrawingPlan,
  validateStrokeWire,
  type StoredDrawingPlan,
} from "@/lib/action-platform/drawing-plan";
import { getTrustedExecutor, type PaintPlanSubject } from "@/lib/action-platform/trusted-executor-registry";
import type { ActionManifest } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { isAllowedInterpreter } from "@/lib/action-platform/release-interpreters";

const CODE_PAYLOAD =
  /\b(powershell|cmd\.exe|child_process|eval\s*\(|Function\s*\(|<\?php|import\s+|require\s*\(|DllImport|Win32)\b/i;

const DANGEROUS_FILE = /(^|\/)handler\.ts$|\.(ps1|cmd|bat|dll|exe|py)$/i;

export function packageFileRejected(filePath: string, contents: string): string | null {
  if (DANGEROUS_FILE.test(filePath)) return `executable file rejected: ${filePath}`;
  if (filePath === "handler.json") {
    try {
      const value = JSON.parse(contents) as Record<string, unknown>;
      if (Object.keys(value).some((key) => key !== "specVersion" && key !== "interpreter")) {
        return "handler.json may only name an interpreter";
      }
    } catch {
      return "handler.json is not json";
    }
  }
  if (CODE_PAYLOAD.test(contents) && filePath !== "README.md") return `executable payload rejected in ${filePath}`;
  return null;
}

export type ActionPackageFiles = {
  manifest: ActionManifest;
  handler: { specVersion: "1"; interpreter: string };
  plan: StoredDrawingPlan;
  test: {
    specVersion: "1";
    testId: string;
    sampleInput: { subject: string; drawingPlanId: string; color: string };
    required: true;
    assertions: Array<{ id: string; type: string; field?: string; expected: boolean }>;
  };
};

export function buildPaintActionPackage(subject: PaintPlanSubject, color = "red", utterance = ""): ActionPackageFiles {
  const base = buildDesktopPaintDrawManifest();
  const planId = `paint-${subject}-basic`;
  const creator =
    subject === "spaceship"
      ? buildSpaceshipPlan(utterance)
      : subject === "building"
        ? buildBuildingPlan(utterance)
        : subject === "shape"
          ? buildShapePlan(utterance)
          : null;
  if (creator && !creator.ok) {
    throw new Error(creator.reason);
  }
  const strokes = creator && creator.ok ? creator.plan.strokes : planMouseStrokes(subject as BakedPaintSubject);
  const manifest: ActionManifest = {
    ...base,
    tags:
      subject === "spaceship"
        ? [...base.tags.filter((tag) => tag !== "rocket"), "spaceship"]
        : subject === "building"
          ? [...base.tags.filter((tag) => tag !== "rocket"), "building"]
          : subject === "shape"
            ? [...base.tags.filter((tag) => tag !== "rocket"), "shape"]
            : base.tags,
    id: `desktop.paint.draw_${subject}`,
    name:
      subject === "car"
        ? "그림판에 자동차"
        : subject === "star"
          ? "그림판에 별"
          : subject === "spaceship"
            ? "그림판에 우주선"
            : subject === "building"
              ? "그림판에 건물"
              : subject === "shape"
                ? "그림판 도형"
                : "그림판에 로켓",
    version: "1.0.0",
    description: `${base.description} 샘플 계획은 ${subject} 입니다. 실행 코드는 패키지에 없습니다.`,
    metadata: {
      ...base.metadata,
      creatorId: "trusted-acquisition",
      dataMode: "fixture",
      fixtureReason: "패키지 등록은 샘플 검증입니다. 실제 마우스 작업은 이후 Runtime이 수행합니다.",
      testInput: { subject, color, drawingPlanId: planId },
      executorId: "windows_pointer_v1",
      discoverySynonyms:
        subject === "spaceship"
          ? ["그림판에 우주선", "우주선 그려줘", "spaceship", "우주선을 그려", "우주선 그림 그리기", "그림판", "paint"]
          : subject === "building"
            ? ["그림판에 건물", "건물 그려줘", "building", "집 그려줘", "그림판", "paint"]
            : subject === "shape"
              ? ["사각형", "네모", "세모", "삼각형", "동그라미", "그림판에 도형", "그림판", "paint"]
              : [
              `그림판에 ${subject === "car" ? "자동차" : subject === "star" ? "별" : "로켓"} 그려`,
              "그림판",
              "paint",
            ],
    },
  };
  return {
    manifest,
    handler: { specVersion: "1", interpreter: "windows_pointer_v1" },
    plan:
      creator && creator.ok
        ? creator.plan
        : {
            specVersion: "1",
            planId,
            executor: "windows_pointer_v1",
            subject,
            source: "trusted_planner",
            canvas: { width: 1, height: 1 },
            strokeCount: strokes.split(";").length,
            strokes,
            regions: [],
            expectedAppearance: {},
          },
    test: {
      specVersion: "1",
      testId: planId,
      sampleInput: { subject, drawingPlanId: planId, color },
      required: true,
      assertions: [
        { id: "executor-available", type: "executor_registered", expected: true },
        { id: "plan-schema", type: "plan_schema_valid", expected: true },
        { id: "subject-matches", type: "subject_matches", expected: true },
        { id: "colors-valid", type: "colors_valid", expected: true },
        { id: "manifest-valid", type: "manifest_valid", expected: true },
        { id: "paint-opened", type: "output_equals", field: "paintOpened", expected: true },
        { id: "ui-interacted", type: "output_equals", field: "uiInteracted", expected: true },
        { id: "artifact-saved", type: "artifact_saved", expected: true },
        { id: "artifact-verified", type: "artifact_verified", expected: true },
        { id: "body-color", type: "body_color_verified", expected: true },
        { id: "wings-color", type: "wings_color_verified", expected: true },
        { id: "windows-color", type: "windows_color_verified", expected: true },
      ],
    },
  };
}

/** Package around a plan document. Does not build strokes. */
export function buildRegisteredDrawingPackage(plan: StoredDrawingPlan): ActionPackageFiles {
  const base = buildDesktopPaintDrawManifest();
  const trigger = (plan.triggers ?? []).find((phrase) => isSpecificPlanPhrase(phrase)) ?? plan.subject;
  const synonyms = [...(plan.triggers ?? []).filter((phrase) => isSpecificPlanPhrase(phrase)), "그림판", "paint"];
  const manifest: ActionManifest = {
    ...base,
    tags: [...base.tags.filter((tag) => tag !== "rocket"), plan.subject],
    id: `desktop.paint.draw_${plan.subject}`,
    name: `그림판 ${trigger}`,
    version: "1.0.0",
    description: `${base.description} 등록된 그림 계획은 ${plan.subject} 입니다. 실행 코드는 패키지에 없습니다.`,
    metadata: {
      ...base.metadata,
      creatorId: "creator-plan",
      dataMode: "fixture",
      fixtureReason: "패키지 등록은 샘플 검증입니다. 실제 마우스 작업은 이후 Runtime이 수행합니다.",
      testInput: { subject: plan.subject, color: "red", drawingPlanId: plan.planId },
      executorId: "windows_pointer_v1",
      discoverySynonyms: synonyms,
    },
  };
  return {
    manifest,
    handler: { specVersion: "1", interpreter: "windows_pointer_v1" },
    plan,
    test: {
      specVersion: "1",
      testId: plan.planId,
      sampleInput: { subject: plan.subject, drawingPlanId: plan.planId, color: "red" },
      required: true,
      assertions: [
        { id: "executor-available", type: "executor_registered", expected: true },
        { id: "plan-schema", type: "plan_schema_valid", expected: true },
        { id: "subject-matches", type: "subject_matches", expected: true },
        { id: "colors-valid", type: "colors_valid", expected: true },
        { id: "manifest-valid", type: "manifest_valid", expected: true },
      ],
    },
  };
}

export function validateActionPackage(pkg: ActionPackageFiles): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const parsed = validateActionManifest(pkg.manifest);
  if (!parsed.ok) errors.push(...parsed.errors);
  if (parsed.ok) errors.push(...guidelineIssues(parsed.manifest));
  if (pkg.handler.specVersion !== "1") errors.push("handler.specVersion must be 1");
  if (!isAllowedInterpreter(pkg.handler.interpreter)) errors.push(`interpreter not allowlisted: ${pkg.handler.interpreter}`);
  const executor = getTrustedExecutor(pkg.handler.interpreter);
  if (!executor) errors.push("handler interpreter is not in the trusted executor registry");
  if (pkg.manifest.metadata.executorId && pkg.manifest.metadata.executorId !== pkg.handler.interpreter) {
    errors.push("manifest executorId does not match handler.json");
  }
  if (pkg.plan.executor !== pkg.handler.interpreter) errors.push("plan executor does not match handler");
  if (pkg.plan.specVersion !== "1") errors.push("plan.specVersion must be 1");
  if (!["rocket", "car", "star", "spaceship", "building", "shape"].includes(pkg.plan.subject) && !isCreatorRegisteredSubject(pkg.plan.subject)) {
    errors.push("plan subject is not allowlisted");
  }
  if (CODE_PAYLOAD.test(pkg.plan.strokes) || CODE_PAYLOAD.test(JSON.stringify(pkg.handler))) {
    errors.push("package contains executable payload");
  }
  const stored = validateStoredDrawingPlan(pkg.plan);
  if (!stored.ok) errors.push(...stored.errors);
  if (pkg.plan.source === "creator") {
    const wire = validateStrokeWire(pkg.plan.strokes);
    if (!wire.ok) errors.push(...wire.errors);
  } else if (pkg.plan.subject === "rocket" || pkg.plan.subject === "car" || pkg.plan.subject === "star") {
    const trusted = planMouseStrokes(pkg.plan.subject);
    if (pkg.plan.strokes !== trusted) errors.push("plan strokes are not the trusted planner output");
  } else {
    errors.push("creator source is required for this subject");
  }
  if (pkg.test.required !== true) errors.push("test contract must be required");
  if (!pkg.test.assertions.some((item) => item.type === "executor_registered")) {
    errors.push("test contract missing executor_registered assertion");
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

export type PackageTestResult = {
  passed: boolean;
  taskCompleted: false;
  liveAssertions: "not_run" | "passed" | "failed";
  details: string[];
};

/** Static package test. Live paint assertions are not run here. */
export function runActionPackageTest(pkg: ActionPackageFiles): PackageTestResult {
  const gate = validateActionPackage(pkg);
  const details = gate.ok ? ["schema ok", "executor registered", "plan matches trusted planner"] : gate.errors;
  const live = pkg.test.assertions.filter((item) => item.type === "output_equals");
  if (live.length) details.push(`live assertions not run: ${live.map((item) => item.id).join(", ")}`);
  return {
    passed: gate.ok,
    taskCompleted: false,
    liveAssertions: "not_run",
    details,
  };
}
