/**
 * Hub package: Software Discovery & Safe Installation (Phase 2.4).
 * Not Agent Core. Install success ≠ user work completed.
 */
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";
import {
  resolveSoftwareAcquireMode,
  runSoftwareAcquisition,
} from "@/lib/action-platform/software/pipeline";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const SOFTWARE_DISCOVER_INSTALL_ACTION_ID = "software.discover-install";

export function buildSoftwareDiscoverInstallManifest(): ActionManifest {
  return {
    id: SOFTWARE_DISCOVER_INSTALL_ACTION_ID,
    name: "소프트웨어 탐색·안전 설치",
    version: "1.0.0",
    description:
      "큐레이션 Software Registry/카탈로그에서 후보를 찾고, 사용자 승인·검증 후에만 winget 등으로 설치합니다. 임의 웹 URL 자동 설치 금지. 설치만으로 사용자 편집 작업 완료로 처리하지 않습니다. 기본은 dry-run입니다.",
    category: "system",
    intent: "software_acquire",
    role: "interact",
    tags: [
      "software",
      "install",
      "download",
      "winget",
      "discovery",
      "windows",
      "video",
      "image",
      "pdf",
      "archive",
    ],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        query: { type: "string", description: "사용자 요청 / 검색어" },
        softwareId: { type: "string", description: "선택적 고정 softwareId" },
        confirmInstall: { type: "boolean", description: "설치 승인" },
        confirmAdmin: { type: "boolean", description: "관리자/UAC 관련 인지 승인" },
        confirmLaunch: { type: "boolean", description: "설치 후 실행 스모크 승인" },
        confirmUnverifiedSignature: { type: "boolean", description: "서명 미확인 설치의 추가 승인" },
        approvedSha256: { type: "string", description: "승인 당시 파일 SHA-256" },
        fixture: { type: "boolean" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "dryRun", "dataMode", "userTaskCompleted"],
      properties: {
        accepted: { type: "boolean" },
        dryRun: { type: "boolean" },
        dataMode: { type: "string" },
        status: { type: "string" },
        message: { type: "string" },
        candidates: { type: "array" },
        selected: { type: "object" },
        download: { type: "object" },
        install: { type: "object" },
        lifecycle: { type: "array" },
        phases: { type: "array" },
        verification: { type: "object" },
        detection: { type: "object" },
        launch: { type: "object" },
        capability: { type: "object" },
        trust: { type: "array" },
        userTaskCompleted: { type: "boolean" },
        warnings: { type: "array" },
        blockedReason: { type: "string" },
      },
    },
    preconditions: ["curated software catalog or registry"],
    steps: [{ id: "acquire", type: "invoke_registered" }],
    effects: ["software discovery", "optional install", "evidence"],
    permissions: [
      {
        id: "software-install",
        label: "소프트웨어 설치",
        scope: "os.software.install",
        risk: "high",
        // Desktop approveSoftwareInstallOp + confirmInstall for real; dry-run needs no confirmDestructive.
      },
    ],
    platforms: ["windows"],
    // network true: winget may hit CDN; dry-run does not. approvedNetwork via Composition when risk≠critical.
    runtimeRequirements: { adapter: "windows-local", network: true },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "cancel_before_execute", maxAttempts: 1 },
    executionPolicy: {
      idempotency: "non_idempotent",
      retryPolicy: "user_approval_required",
      sideEffectLevel: "external",
      executionGuarantee: "at_most_once",
    },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "dry-run/fixture default; real install gated by env + confirmInstall",
      testInput: { query: "무료 영상 편집 프로그램 설치", fixture: true },
      minRows: 0,
      discoverySynonyms: [
        "프로그램 설치",
        "소프트웨어 설치",
        "설치해줘",
        "winget",
        "영상 편집 프로그램",
        "무료 프로그램 찾아서 설치",
      ],
    },
  };
}

export async function installSoftwareDiscoverInstallHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildSoftwareDiscoverInstallManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);

  registerActionHandler(SOFTWARE_DISCOVER_INSTALL_ACTION_ID, async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const wantFixture = input.fixture === true;
    const mode = wantFixture
      ? "fixture"
      : resolveSoftwareAcquireMode({
          dryRun: opts.dryRun,
          allowRealInstall: (opts as { allowRealInstall?: boolean }).allowRealInstall === true,
        });

    // confirmation from Runtime schema gate — also honor confirmInstall input
    const confirmInstall =
      input.confirmInstall === true || input.confirmation === true;

    const result = await runSoftwareAcquisition({
      query: String(input.query ?? ""),
      softwareId: input.softwareId ? String(input.softwareId) : null,
      mode,
      confirmInstall,
      confirmAdmin: input.confirmAdmin === true,
      confirmLaunch: input.confirmLaunch === true,
      confirmUnverifiedSignature: input.confirmUnverifiedSignature === true,
      approvedSha256: input.approvedSha256 ? String(input.approvedSha256) : null,
    });

    // Dry-run/fixture: accepted with userTaskCompleted false is success of acquisition planning
    // Real without confirm: blocked — accepted false
    const checks = [
      {
        rule: "runtime_accepted" as const,
        passed: result.accepted,
        detail: result.message,
      },
    ];
    if (result.userTaskCompleted !== false) {
      checks.push({
        rule: "runtime_accepted" as const,
        passed: false,
        detail: "userTaskCompleted must remain false for install-only Action",
      });
    }

    return {
      output: {
        accepted: result.accepted,
        dryRun: result.dryRun,
        dataMode: result.dataMode,
        status: result.status,
        message: result.message,
        query: result.query,
        category: result.category,
        candidates: result.candidates,
        selected: result.selected,
        download: result.download,
        install: result.install,
        lifecycle: result.lifecycle,
        phases: result.phases ?? [],
        verification: result.verification ?? null,
        detection: result.detection ?? null,
        launch: result.launch ?? null,
        capability: result.capability ?? null,
        trust: result.trust ?? [],
        userTaskCompleted: false,
        warnings: result.warnings,
        blockedReason: result.blockedReason,
      },
      logs: [
        `software-acquire mode=${mode} status=${result.status} selected=${result.selected?.softwareId ?? "none"}`,
        `lifecycle=${result.lifecycle.join("→")}`,
      ],
      checks,
    };
  });

  return { actionId: SOFTWARE_DISCOVER_INSTALL_ACTION_ID };
}
