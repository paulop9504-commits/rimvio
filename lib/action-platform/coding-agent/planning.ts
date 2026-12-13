import { BUILTIN_ACTIONS } from "@/lib/action-platform/builtins";
import type { ActionManifest } from "@/lib/action-platform/types";
import type { AgentTask, PlanStep } from "@/lib/action-platform/coding-agent/types";
import type { ProjectIndex } from "@/lib/action-platform/coding-agent/context-builder";

export function inferRequirements(utterance: string, mode: AgentTask["mode"]): string[] {
  const requirements = [
    "자연어 요청을 프로젝트 파일로 구현한다",
    "실행·검증 없이 완료로 표시하지 않는다",
  ];
  if (mode === "rimvio_guide") {
    requirements.push(
      "Rimvio Action Standard(manifest)를 만족한다",
      "Guideline 검사를 통과한다",
      "Verification rules를 실제 Runtime으로 통과한다",
      "검증 전에는 Release Package를 만들지 않는다",
    );
  }
  if (/가격|최저가|쿠팡|판매처/.test(utterance)) {
    requirements.push("가격 비교 결과를 산출한다 (현재는 fixture/sample 허용, live API 미승인 시 명시)");
  }
  if (/엑셀|excel|xlsx|보고서/.test(utterance)) {
    requirements.push("검증된 xlsx 아티팩트를 생성한다");
  }
  return requirements;
}

export function inferAcceptance(utterance: string, mode: AgentTask["mode"]): string[] {
  const criteria = [
    "관련 파일이 프로젝트에 존재한다",
    "Build/구조 검사가 통과한다",
    "테스트(또는 Action Runtime test)가 통과한다",
  ];
  if (mode === "rimvio_guide") {
    criteria.push("guideline.passed === true", "execution.verified === true", "release package ready only after verify");
  }
  if (/가격|최저가/.test(utterance)) {
    criteria.push("output에 최저가 정보가 포함된다");
  }
  return criteria;
}

export function buildInitialPlan(mode: AgentTask["mode"]): PlanStep[] {
  const steps: PlanStep[] = [
    { id: "observe", title: "프로젝트 관찰", status: "pending" },
    { id: "plan", title: "개발 계획", status: "pending" },
    { id: "scaffold", title: "파일 생성/수정", status: "pending" },
    { id: "build", title: "Build / TypeCheck", status: "pending" },
    { id: "test", title: "Test 실행", status: "pending" },
    { id: "verify", title: "Verification", status: "pending" },
  ];
  if (mode === "rimvio_guide") {
    steps.push({ id: "release", title: "Release Package 준비", status: "pending" });
  }
  steps.push({ id: "complete", title: "결과 보고", status: "pending" });
  return steps;
}

export function draftGuideManifest(projectId: string, utterance: string): ActionManifest {
  const commerce = /가격|최저가|판매처|쿠팡|갤럭시|상품/.test(utterance);
  const base = structuredClone(
    BUILTIN_ACTIONS.find((action) => action.id === (commerce ? "commerce.price-compare" : "research.sector-brief"))!,
  );
  const clipped = utterance.trim().slice(0, 120);
  base.id = `studio.${projectId}`;
  base.name = commerce ? "가격 비교 Action" : "섹터 브리프 Action";
  base.version = "0.1.0";
  base.description = commerce
    ? `가격과 판매처, 최저가를 샘플 표로 비교합니다. 요청: ${clipped}. 실제 쇼핑몰은 조회하지 않습니다.`
    : `요청을 샘플 데이터로 처리합니다. 요청: ${clipped}.`;
  base.metadata = {
    ...base.metadata,
    creatorId: "guest",
    fixtureReason: commerce
      ? "쇼핑몰 API 승인이 없어 샘플 판매처만 사용합니다."
      : "외부 API 승인이 없어 샘플 데이터만 사용합니다.",
  };
  return base;
}

export function handlerSource(manifest: ActionManifest): string {
  return `/** Runtime executes action.json. This module is documentation for Studio. */\nexport const actionId = ${JSON.stringify(manifest.id)};\nexport const manifest = ${JSON.stringify(manifest, null, 2)} as const;\n`;
}

export function readmeSource(manifest: ActionManifest, utterance: string): string {
  return `# ${manifest.name}\n\n${manifest.description}\n\n- dataMode: ${manifest.metadata.dataMode}\n- reason: ${manifest.metadata.fixtureReason ?? ""}\n- request: ${utterance.trim()}\n\n실행은 action.json steps만 수행합니다. live API는 승인 전까지 사용하지 않습니다.\n`;
}

export function planObservationNotes(index: ProjectIndex): string[] {
  return [
    `파일 ${index.files.length}개`,
    `action.json ${index.hasActionJson ? "있음" : "없음"}`,
    `패턴: ${index.patterns.join(", ") || "없음"}`,
  ];
}

/** Nested Studio tree matching Hub Studio reference (plus root action.json for Runtime). */
export function studioTreeFiles(manifest: ActionManifest, utterance: string): Array<{ path: string; contents: string }> {
  const slug = manifest.id.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^studio\./, "") || "action";
  const actionDir = `src/actions/${slug}`;
  return [
    {
      path: `${actionDir}/index.ts`,
      contents: `/** Studio entry — Runtime executes root action.json steps. */\nexport const productAction = ${JSON.stringify(
        {
          id: manifest.id,
          name: manifest.name,
          intent: manifest.intent,
          steps: manifest.steps.map((step) => step.id),
          verification: manifest.verification,
          recovery: manifest.recovery,
        },
        null,
        2,
      )} as const;\n`,
    },
    {
      path: `${actionDir}/schema.ts`,
      contents: `export const inputSchema = ${JSON.stringify(manifest.inputSchema, null, 2)} as const;\nexport const outputSchema = ${JSON.stringify(manifest.outputSchema, null, 2)} as const;\n`,
    },
    {
      path: `${actionDir}/verify.ts`,
      contents: `export const verificationRules = ${JSON.stringify(manifest.verification.rules, null, 2)} as const;\nexport const recovery = ${JSON.stringify(manifest.recovery, null, 2)} as const;\n`,
    },
    {
      path: `${actionDir}/runtime.ts`,
      contents: `/** Adapter hint for Studio — fixture Runtime is authoritative until live API approval. */\nexport const runtimeRequirements = ${JSON.stringify(manifest.runtimeRequirements, null, 2)} as const;\nexport const dataMode = ${JSON.stringify(manifest.metadata.dataMode)} as const;\n`,
    },
    {
      path: "src/types/index.ts",
      contents: `export type ActionManifest = {\n  id: string;\n  name: string;\n  version: string;\n  intent: string;\n};\n`,
    },
    {
      path: "src/lib/utils.ts",
      contents: `export function formatKrw(value: number): string {\n  return new Intl.NumberFormat("ko-KR").format(value) + "원";\n}\n`,
    },
    {
      path: "rimvio.config.ts",
      contents: `export default {\n  actionId: ${JSON.stringify(manifest.id)},\n  version: ${JSON.stringify(manifest.version)},\n  dataMode: ${JSON.stringify(manifest.metadata.dataMode)},\n} as const;\n`,
    },
    {
      path: "package.json",
      contents: `${JSON.stringify(
        {
          name: slug,
          version: manifest.version,
          private: true,
          description: manifest.description,
        },
        null,
        2,
      )}\n`,
    },
    {
      path: "guide.md",
      contents: `# Rimvio Guide\n\nRequest:\n${utterance.trim()}\n\n- Keep action.json as Runtime SSOT\n- Do not claim live mall scrape without API approval\n- Verification must pass before Hub deploy\n`,
    },
  ];
}
