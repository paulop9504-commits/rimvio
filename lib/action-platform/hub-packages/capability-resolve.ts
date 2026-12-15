/**
 * Hub package: Capability Gap Resolution & Action Acquisition (Phase 2.5).
 */
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";
import { resolveCapabilityAcquisition } from "@/lib/action-platform/capability-acquisition/resolve";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const CAPABILITY_RESOLVE_ACTION_ID = "capability.resolve";

export function buildCapabilityResolveManifest(): ActionManifest {
  return {
    id: CAPABILITY_RESOLVE_ACTION_ID,
    name: "Capability 확보·Action 획득",
    version: "1.0.0",
    description:
      "Hub/Composition/Software/Action 생성 전략으로 부족한 Capability를 해석합니다. 검증 없는 Action은 Trusted로 올리지 않으며, 확보만으로 사용자 본 작업을 완료 처리하지 않습니다.",
    category: "system",
    intent: "capability_resolve",
    role: "verify",
    tags: [
      "capability",
      "acquisition",
      "action",
      "gap",
      "pdf",
      "merge",
      "studio",
      "hub",
    ],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        query: { type: "string" },
        approveActionCreate: { type: "boolean" },
        approvePublish: { type: "boolean" },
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
        gap: { type: "object" },
        strategyUsed: { type: "string" },
        strategyTried: { type: "array" },
        acquisition: { type: "object" },
        softwareHint: { type: "object" },
        phases: { type: "array" },
        warnings: { type: "array" },
        userTaskCompleted: { type: "boolean" },
      },
    },
    preconditions: [],
    steps: [{ id: "resolve", type: "invoke_registered" }],
    effects: ["capability resolution", "optional action draft"],
    permissions: [
      {
        id: "capability-resolve",
        label: "Capability 해석",
        scope: "hub.capability",
        risk: "medium",
      },
    ],
    platforms: ["windows", "cross-platform"],
    runtimeRequirements: { adapter: "windows-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "resolution/advisory by default; create/publish gated",
      testInput: { query: "PDF 여러 개 합쳐줘", fixture: true },
      minRows: 0,
      discoverySynonyms: [
        "capability",
        "기능 없으면",
        "action 만들어",
        "pdf 합쳐",
        "pdf 병합",
        "능력 확보",
      ],
    },
  };
}

export async function installCapabilityResolveHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildCapabilityResolveManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);

  registerActionHandler(CAPABILITY_RESOLVE_ACTION_ID, async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const query = String(input.query ?? "").trim() || "capability resolve";
    const dryRun =
      input.fixture === true
        ? true
        : opts.dryRun === true || input.approveActionCreate !== true;

    const result = await resolveCapabilityAcquisition(query, {
      dryRun,
      approveActionCreate: input.approveActionCreate === true && input.fixture !== true,
      approvePublish: input.approvePublish === true,
      allowUntrustedSandbox: true,
    });

    return {
      output: {
        accepted: result.accepted,
        dryRun: result.dryRun,
        dataMode: result.dataMode,
        status: result.status,
        message: result.message,
        gap: result.gap,
        strategyUsed: result.strategyUsed,
        strategyTried: result.strategyTried,
        acquisition: result.acquisition,
        softwareHint: result.softwareHint,
        phases: result.phases,
        engineDecision: result.engine?.decision ?? null,
        verificationLevel: result.engine?.verificationLevel ?? null,
        warnings: result.warnings,
        userTaskCompleted: false,
      },
      logs: [
        `capability-resolve status=${result.status} strategy=${result.strategyUsed}`,
        ...result.phases.map((p) => `${p.id}:${p.status} ${p.detail}`),
      ],
      checks: [
        {
          rule: "runtime_accepted",
          passed: result.accepted,
          detail: result.message,
        },
      ],
    };
  });

  return { actionId: CAPABILITY_RESOLVE_ACTION_ID };
}
