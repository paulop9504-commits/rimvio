/**
 * Trusted executor inventory. Only interpreters that exist in this process.
 * A name here is not a license to run uploaded code.
 */
import { utteranceRequestsComposableShape } from "@/lib/action-platform/drawing-plan";
import { isAllowedInterpreter, type HandlerInterpreterId } from "@/lib/action-platform/release-interpreters";

export type ExecutorCompatibility = "compatible" | "partially_compatible" | "incompatible" | "unavailable";

export type TrustedExecutorRecord = {
  executorId: HandlerInterpreterId;
  version: string;
  description: string;
  supportedPlatforms: Array<"windows" | "cross-platform">;
  supportedApplications: string[];
  capabilities: string[];
  executionMode: "fixture" | "real_when_allowed";
  timeoutMs: number;
  trustedStatus: "trusted";
  availability: "registered";
};

const EXECUTORS: TrustedExecutorRecord[] = [
  {
    executorId: "text_stats_v1",
    version: "1",
    description: "글자 수, 단어 수, 문장 수를 셉니다.",
    supportedPlatforms: ["cross-platform"],
    supportedApplications: [],
    capabilities: ["character_count"],
    executionMode: "fixture",
    timeoutMs: 30_000,
    trustedStatus: "trusted",
    availability: "registered",
  },
  {
    executorId: "desktop_draw_fixture_v1",
    version: "1",
    description: "견본 SVG 파일을 만듭니다. 그림판 마우스는 움직이지 않습니다.",
    supportedPlatforms: ["cross-platform"],
    supportedApplications: [],
    capabilities: ["svg_fixture"],
    executionMode: "fixture",
    timeoutMs: 30_000,
    trustedStatus: "trusted",
    availability: "registered",
  },
  {
    executorId: "windows_pointer_v1",
    version: "1",
    description: "Windows 그림판에서 검증된 획 계획만 마우스로 칠합니다. 로켓·자동차·별·우주선·건물·도형은 기존 계획이고, 그 밖의 그림은 등록된 plan.json 입니다.",
    supportedPlatforms: ["windows"],
    supportedApplications: ["mspaint"],
    capabilities: ["paint_pointer_stroke", "creator_stroke_plan"],
    executionMode: "real_when_allowed",
    timeoutMs: 180_000,
    trustedStatus: "trusted",
    availability: "registered",
  },
];

export function listTrustedExecutors(): TrustedExecutorRecord[] {
  return EXECUTORS.filter((row) => isAllowedInterpreter(row.executorId));
}

export function getTrustedExecutor(executorId: string): TrustedExecutorRecord | null {
  return listTrustedExecutors().find((row) => row.executorId === executorId) ?? null;
}

export type PaintPlanSubject = "rocket" | "car" | "star" | "spaceship" | "building" | "shape";

export function paintSubjectFromUtterance(utterance: string): PaintPlanSubject | null {
  if (!/그림판|mspaint|\bpaint\b/i.test(utterance)) return null;
  if (/우주선|\bspaceship\b/i.test(utterance)) return "spaceship";
  if (/건물|\bbuilding\b|\bhouse\b/i.test(utterance)) return "building";
  if (utteranceRequestsComposableShape(utterance)) return "shape";
  if (/자동차|\bcar\b/i.test(utterance)) return "car";
  if (/별|\bstar\b/i.test(utterance)) return "star";
  if (/로켓|\brocket\b/i.test(utterance)) return "rocket";
  return null;
}

export function unsupportedPaintSubject(utterance: string): string | null {
  if (!/그림판|mspaint|\bpaint\b/i.test(utterance)) return null;
  if (/드래곤|\bdragon\b/i.test(utterance)) return "dragon";
  return null;
}

export function matchUtteranceToExecutor(utterance: string): {
  compatibility: ExecutorCompatibility;
  executorId: HandlerInterpreterId | null;
  subject: PaintPlanSubject | null;
  unsupportedSubject: string | null;
  reason: string;
} {
  const subject = paintSubjectFromUtterance(utterance);
  const unsupportedSubject = unsupportedPaintSubject(utterance);
  if (/그림판|mspaint|\bpaint\b/i.test(utterance)) {
    if (!getTrustedExecutor("windows_pointer_v1")) {
      return { compatibility: "unavailable", executorId: null, subject, unsupportedSubject, reason: "windows_pointer_v1 이 레지스트리에 없습니다." };
    }
    if (unsupportedSubject) {
      return {
        compatibility: "incompatible",
        executorId: "windows_pointer_v1",
        subject: null,
        unsupportedSubject,
        reason: `${unsupportedSubject} 을 그리는 계획이 없습니다. 로켓이나 우주선으로 바꾸지 않았습니다.`,
      };
    }
    if (!subject) {
      return {
        compatibility: "partially_compatible",
        executorId: "windows_pointer_v1",
        subject: null,
        unsupportedSubject: null,
        reason: "그림판 실행기는 로켓, 자동차, 별, 우주선, 건물, 그리고 사각형·세모·동그라미 계획만 받습니다. 요청에서 대상을 찾지 못했습니다.",
      };
    }
    return {
      compatibility: "compatible",
      executorId: "windows_pointer_v1",
      subject,
      unsupportedSubject: null,
      reason: `${subject} 계획은 windows_pointer_v1 이 처리합니다.`,
    };
  }
  if (/엑셀|\bexcel\b|브라우저|\bbrowser\b|영상\s*편집/i.test(utterance)) {
    return {
      compatibility: "unavailable",
      executorId: null,
      subject: null,
      unsupportedSubject: null,
      reason: "이 프로그램을 조작하는 Trusted Executor가 레지스트리에 없습니다.",
    };
  }
  return { compatibility: "incompatible", executorId: null, subject: null, unsupportedSubject: null, reason: "연결된 Trusted Executor가 없습니다." };
}
