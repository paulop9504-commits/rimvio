/**
 * Capability Acquisition orchestrator — strategies 1→5, no new Runtime.
 */
import { createHash } from "node:crypto";
import { discoverHubActions } from "@/lib/action-platform/discovery";
import {
  evaluateCandidate,
  planCapabilityAcquisition,
  registrationState,
  SAFE_CONTRACT_SOURCE,
} from "@/lib/action-platform/capability-acquisition/engine";
import { detectCapabilityGap, gapStatusLabel } from "@/lib/action-platform/capability-acquisition/gap";
import { draftActionForCategory } from "@/lib/action-platform/capability-acquisition/draft-action";
import { validateAcquiredAction } from "@/lib/action-platform/capability-acquisition/validate-acquired";
import {
  getActionTrust,
  setActionTrust,
  trustAfterVersionChange,
} from "@/lib/action-platform/capability-acquisition/trust-store";
import { createPdfMergeHandler } from "@/lib/action-platform/capability-acquisition/pdf-merge-handler";
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { detectSoftwareCategory } from "@/lib/action-platform/software/discover";
import type {
  AcquisitionStrategy,
  CapabilityAcquisitionResult,
} from "@/lib/action-platform/capability-acquisition/types";

export type ResolveCapabilityOptions = {
  dryRun?: boolean;
  /** Create draft Action when action_missing */
  approveActionCreate?: boolean;
  /** Publish tested Action to Hub (still not auto-trusted) */
  approvePublish?: boolean;
  /** Allow sandbox execution of non-trusted Actions during validation */
  allowUntrustedSandbox?: boolean;
};

export function resolveCapabilityAcquireMode(options: {
  dryRun?: boolean;
  fixture?: boolean;
}): "dry_run" | "fixture" | "live" {
  if (options.fixture) return "fixture";
  if (options.dryRun === true) return "dry_run";
  return "live";
}

export async function resolveCapabilityAcquisition(
  utterance: string,
  options: ResolveCapabilityOptions = {},
): Promise<CapabilityAcquisitionResult> {
  const phases: CapabilityAcquisitionResult["phases"] = [];
  const warnings: string[] = [];
  const strategyTried: AcquisitionStrategy[] = [];
  const dryRun = options.dryRun === true;

  phases.push({ id: "search_existing", status: "running", detail: "Hub Discovery" });
  const rawHits = await discoverHubActions(utterance, 8);
  // Exclude meta acquisition Actions — they must not satisfy domain Capability as "available"
  const hits = rawHits.filter(
    (h) =>
      h.action.id !== "capability.resolve" &&
      h.action.intent !== "capability_resolve" &&
      h.action.id !== "software.discover-install" &&
      h.action.intent !== "software_acquire",
  );
  const gap = detectCapabilityGap(utterance, hits);
  const enginePlan = planCapabilityAcquisition(gap);
  phases[0] = {
    id: "search_existing",
    status: "done",
    detail: `${gapStatusLabel(gap.status)} · hits=${hits.length}`,
  };

  // Strategy 1 — existing
  if (gap.status === "available") {
    strategyTried.push("existing_hub_action");
    return {
      accepted: true,
      status: "resolved",
      message: gap.message,
      dryRun: true,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "existing_hub_action",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings: ["Use existing Hub Action via normal runProductAgent Discovery — acquisition not required"],
      phases: [
        ...phases,
        { id: "acquire", status: "skipped", detail: "already available" },
      ],
    };
  }

  // Strategy 2 — composition
  if (gap.status === "composable") {
    strategyTried.push("action_composition");
    return {
      accepted: true,
      status: "resolved",
      message: gap.message,
      dryRun: true,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "action_composition",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings: ["Composer/Composition path should bind multiple Actions — acquisition not required"],
      phases: [
        ...phases,
        { id: "compose", status: "done", detail: gap.matchedActionIds.join(" + ") },
      ],
    };
  }

  // verification_missing — never execute
  if (gap.status === "verification_missing") {
    strategyTried.push("none");
    return {
      accepted: false,
      status: "blocked",
      message: gap.message,
      dryRun: true,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "none",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings,
      phases: [
        ...phases,
        { id: "blocked", status: "failed", detail: "verification_missing" },
      ],
    };
  }

  if (gap.status === "unsupported") {
    strategyTried.push("none");
    return {
      accepted: false,
      status: "unsupported",
      message: gap.message,
      dryRun: true,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "none",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings,
      phases: [...phases, { id: "unsupported", status: "failed", detail: gap.message }],
    };
  }

  // Strategy 4 — software (before action create for install-shaped requests)
  if (gap.status === "software_missing") {
    strategyTried.push("software_acquisition");
    const cat = detectSoftwareCategory(utterance);
    return {
      accepted: true,
      status: "partial",
      message:
        "Software Acquisition(Phase 2.4 software.discover-install) 경로를 사용하세요. 프로그램 설치와 Action Capability 확보는 별개입니다.",
      dryRun: true,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "software_acquisition",
      acquisition: null,
      softwareHint: {
        suggested: true,
        category: cat === "unknown" ? null : cat,
        message: "Hub Action software.discover-install",
      },
      userTaskCompleted: false,
      engine: enginePlan,
      warnings: ["software install ≠ capability to perform domain task"],
      phases: [
        ...phases,
        { id: "software", status: "done", detail: "defer to Phase 2.4" },
      ],
    };
  }

  // Strategy 3 — local runtime probe (honest: no generic OS capability invent)
  strategyTried.push("local_runtime");
  phases.push({
    id: "local_runtime",
    status: "done",
    detail: "No generic Local Runtime Capability for this Need — continue",
  });

  // Strategy 5 — action creation
  strategyTried.push("action_creation");
  phases.push({ id: "action_create", status: "running", detail: "draft Action" });

  if (dryRun || !options.approveActionCreate) {
    phases.push({
      id: "action_create",
      status: dryRun ? "done" : "blocked",
      detail: dryRun
        ? "dry-run — draft not persisted (approveActionCreate required)"
        : "approveActionCreate required",
    });
    return {
      accepted: dryRun,
      status: dryRun ? "dry_run" : "blocked",
      message: dryRun
        ? `${gap.message} Action 생성 후보 category=${gap.category ?? "unknown"}. 실제 생성은 approveActionCreate=true 필요. Trusted 자동 승격 없음.`
        : "Action 생성 승인이 없습니다 (approveActionCreate).",
      dryRun: dryRun,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "action_creation",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings: ["생성·검증되지 않은 Action을 검증 완료로 표시하지 않음"],
      phases,
    };
  }

  const projectKey = createHash("sha256").update(utterance).digest("hex").slice(0, 10);
  const draft = draftActionForCategory(gap.category, projectKey);
  if (!draft) {
    return {
      accepted: false,
      status: "partial",
      message: `category=${gap.category} 에 대한 Action 템플릿이 아직 없습니다. Studio Coding Agent로 수동 생성이 필요합니다.`,
      dryRun: false,
      dataMode: "fixture",
      gap,
      strategyTried,
      strategyUsed: "action_creation",
      acquisition: null,
      softwareHint: null,
      userTaskCompleted: false,
      engine: enginePlan,
      warnings: ["no draft template"],
      phases: [...phases, { id: "action_create", status: "failed", detail: "no template" }],
    };
  }

  const prevTrust = await getActionTrust(draft.id);
  const rolled = trustAfterVersionChange(prevTrust, draft.version);

  phases.push({ id: "validate", status: "running", detail: "schema/guideline/security/functional" });
  if (draft.intent === "pdf_merge") {
    registerActionHandler(draft.id, createPdfMergeHandler());
  }
  const validation = await validateAcquiredAction(draft, {
    runFunctional: options.allowUntrustedSandbox !== false,
  });
  phases.push({
    id: "validate",
    status: validation.functionalOk ? "done" : "failed",
    detail: validation.detail,
  });

  // Never mark trusted here
  const trustLevel =
    validation.trustLevel === "tested" ? "tested" : validation.trustLevel === "generated" ? "generated" : rolled;

  let published = false;
  if (options.approvePublish === true && trustLevel === "tested") {
    phases.push({ id: "publish", status: "running", detail: "Hub publish (not auto-trusted)" });
    await publishAction(draft);
    if (draft.intent === "pdf_merge") {
      registerActionHandler(draft.id, createPdfMergeHandler());
    }
    published = true;
    await setActionTrust({
      actionId: draft.id,
      version: draft.version,
      trustLevel: "verified", // published + tested → verified; trusted needs separate policy later
      updatedAt: new Date().toISOString(),
      validationDetail: validation.detail,
      published: true,
    });
    phases.push({
      id: "publish",
      status: "done",
      detail: `${draft.id}@${draft.version} verified (not auto trusted-elevated beyond verified)`,
    });
  } else {
    await setActionTrust({
      actionId: draft.id,
      version: draft.version,
      trustLevel,
      updatedAt: new Date().toISOString(),
      validationDetail: validation.detail,
      published: false,
    });
    if (options.approvePublish === true && trustLevel !== "tested") {
      warnings.push("Publish denied — functional/schema validation incomplete");
    }
  }

  const ok = validation.schemaOk && validation.guidelineOk && validation.securityOk;
  const evaluated = evaluateCandidate(SAFE_CONTRACT_SOURCE);
  const engine = {
    ...enginePlan,
    verificationLevel:
      ok && validation.functionalOk && evaluated.verificationLevel === "SANDBOX_VERIFIED"
        ? ("INTEGRATION_VERIFIED" as const)
        : evaluated.verificationLevel,
    qualityScore: evaluated.qualityScore,
    securityRisk: evaluated.securityRisk,
    registrationState: registrationState({
      staticOk: evaluated.verificationLevel !== "FAILED" && evaluated.verificationLevel !== "NOT_VERIFIED",
      sandboxOk: evaluated.verificationLevel === "SANDBOX_VERIFIED" || evaluated.independentCheck,
      securityBlocked: evaluated.securityRisk === "high",
      approvePublish: options.approvePublish === true && ok,
      published,
    }),
  };
  return {
    accepted: ok,
    status: ok ? (published ? "resolved" : "partial") : "blocked",
    message: ok
      ? published
        ? `Action ${draft.id} 생성·검증·Hub 등록(verified). 사용자 본 작업 실행은 별도 Discovery→Runtime. userTaskCompleted=false.`
        : `Action ${draft.id} 생성·검증(trust=${trustLevel}). Hub Publish는 approvePublish + tested 필요.`
      : `Action 검증 실패: ${validation.detail}`,
    dryRun: false,
    dataMode: "fixture",
    gap,
    strategyTried,
    strategyUsed: "action_creation",
    acquisition: {
      actionId: draft.id,
      version: draft.version,
      trustLevel: published ? "verified" : trustLevel,
      source: "generated",
      validation: {
        schemaOk: validation.schemaOk,
        guidelineOk: validation.guidelineOk,
        functionalOk: validation.functionalOk,
        securityOk: validation.securityOk,
        detail: validation.detail,
      },
      published,
      priorVerificationInherited: false,
    },
    softwareHint: null,
    userTaskCompleted: false,
    engine,
    warnings: [
      ...warnings,
      "Hub 등록만으로 Trusted 자동 처리하지 않음",
      "버전 변경 시 이전 Verification 자동 승계 없음",
    ],
    phases,
  };
}
