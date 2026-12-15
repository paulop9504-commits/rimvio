/**
 * Phase 2.7 — Capability acquisition decisions on the existing resolver.
 * Templates and deterministic checks only. No free-form generated shell.
 * vm sandbox is not an OS isolation boundary.
 */
import { createHash } from "node:crypto";
import { assertSandboxSource, runCodeSandbox } from "@/lib/action-platform/code-sandbox";
import { CSV_MERGE_XLSX_ACTION_ID } from "@/lib/action-platform/hub-packages/csv-merge-xlsx";
import { DESKTOP_PAINT_DRAW_ACTION_ID } from "@/lib/action-platform/hub-packages/desktop-paint-draw";
import type { CapabilityGapReport } from "@/lib/action-platform/capability-acquisition/types";

export type GapType =
  | "ACTION_NOT_FOUND"
  | "ACTION_INPUT_SCHEMA_MISMATCH"
  | "ACTION_OUTPUT_SCHEMA_MISMATCH"
  | "ACTION_RUNTIME_UNAVAILABLE"
  | "ACTION_DEPENDENCY_MISSING"
  | "SOFTWARE_NOT_INSTALLED"
  | "SOFTWARE_VERSION_INCOMPATIBLE"
  | "PERMISSION_REQUIRED"
  | "VERIFICATION_UNAVAILABLE"
  | "ACTION_QUALITY_INSUFFICIENT"
  | "ACTION_FAILURE_REPEATED"
  | "WORKFLOW_COMPOSITION_FAILED"
  | "ALTERNATIVE_ACTION_AVAILABLE"
  | "ACTION_NOT_SAFE_FOR_EXECUTION";

export type AcquisitionDecision =
  | "REUSE_EXISTING_ACTION"
  | "COMPOSE_EXISTING_ACTIONS"
  | "ADAPT_EXISTING_ACTION"
  | "DISCOVER_SOFTWARE"
  | "REQUEST_USER_INPUT"
  | "GENERATE_NEW_ACTION"
  | "REQUIRE_APPROVAL"
  | "BLOCK_UNSAFE_ACTION"
  | "REPORT_CAPABILITY_GAP";

export type VerificationLevel =
  | "NOT_VERIFIED"
  | "STATIC_VERIFIED"
  | "UNIT_VERIFIED"
  | "SANDBOX_VERIFIED"
  | "INTEGRATION_VERIFIED"
  | "REAL_ENVIRONMENT_VERIFIED"
  | "FAILED"
  | "PARTIAL";

export type RegistrationState =
  | "GENERATED"
  | "STATIC_CHECKED"
  | "TESTED"
  | "SANDBOX_VERIFIED"
  | "INTEGRATION_VERIFIED"
  | "REVIEW_REQUIRED"
  | "APPROVED"
  | "REGISTERED"
  | "PUBLISHED"
  | "DEPRECATED"
  | "REVOKED";

const KNOWN_PACKAGE: Record<string, string> = {
  csv_merge: CSV_MERGE_XLSX_ACTION_ID,
  desktop_paint: DESKTOP_PAINT_DRAW_ACTION_ID,
};

const FORBIDDEN_SOURCE =
  /\b(require|import\s*\(|process|child_process|powershell|cmd\.exe|fs\b|eval\s*\(|Function\s*\(|registry|reg\s+add|net\s+user|cookie)\b/i;

export type GapRecord = {
  gapId: string;
  intent: string;
  gapType: GapType;
  requiredCapability: string;
  requiredRuntime: string;
  existingAlternatives: string[];
  riskLevel: "low" | "medium" | "high";
  acquisitionAllowed: boolean;
};

export function classifyGap(gap: CapabilityGapReport): GapRecord {
  const category = gap.category ?? "unknown";
  const known = KNOWN_PACKAGE[category];
  let gapType: GapType = "ACTION_NOT_FOUND";
  if (gap.status === "available" || gap.status === "composable") gapType = "ALTERNATIVE_ACTION_AVAILABLE";
  else if (gap.status === "software_missing") gapType = "SOFTWARE_NOT_INSTALLED";
  else if (gap.status === "verification_missing") gapType = "VERIFICATION_UNAVAILABLE";
  else if (gap.status === "permission_required") gapType = "PERMISSION_REQUIRED";
  else if (gap.status === "runtime_missing") gapType = "ACTION_RUNTIME_UNAVAILABLE";
  else if (gap.status === "unsupported") gapType = "ACTION_NOT_SAFE_FOR_EXECUTION";
  else if (known && !gap.matchedActionIds.includes(known)) gapType = "ACTION_NOT_FOUND";

  const acquisitionAllowed = gap.status === "action_missing" && category === "pdf_merge";
  return {
    gapId: `gap_${createHash("sha256").update(gap.utterance).digest("hex").slice(0, 10)}`,
    intent: category,
    gapType,
    requiredCapability: known ?? (category === "pdf_merge" ? "document.pdf.merge" : category),
    requiredRuntime: "windows-local",
    existingAlternatives: known ? [known] : gap.matchedActionIds.slice(0, 6),
    riskLevel: gap.status === "software_missing" ? "high" : category === "pdf_merge" ? "medium" : "low",
    acquisitionAllowed,
  };
}

export function decideAcquisition(gap: CapabilityGapReport): AcquisitionDecision {
  if (gap.status === "available") return "REUSE_EXISTING_ACTION";
  if (gap.status === "composable") return "COMPOSE_EXISTING_ACTIONS";
  if (gap.status === "software_missing") return "DISCOVER_SOFTWARE";
  if (gap.status === "verification_missing") return "BLOCK_UNSAFE_ACTION";
  if (gap.status === "unsupported") {
    if (gap.category && KNOWN_PACKAGE[gap.category]) return "REUSE_EXISTING_ACTION";
    return "BLOCK_UNSAFE_ACTION";
  }
  if (gap.status === "permission_required") return "REQUIRE_APPROVAL";
  const known = gap.category ? KNOWN_PACKAGE[gap.category] : undefined;
  if (known) return "REUSE_EXISTING_ACTION";
  if (gap.category === "pdf_merge" && gap.status === "action_missing") return "GENERATE_NEW_ACTION";
  if (!gap.category) return "REQUEST_USER_INPUT";
  return "REPORT_CAPABILITY_GAP";
}

export type ActionSpecification = {
  actionId: string;
  canonicalIntent: string;
  version: string;
  inputSchema: { required: string[] };
  outputSchema: { required: string[] };
  reuseActionId: string | null;
  securityConstraints: string[];
  verificationPlan: string[];
  valid: boolean;
  errors: string[];
};

export function buildSpecification(gap: CapabilityGapReport): ActionSpecification {
  const decision = decideAcquisition(gap);
  const known = gap.category ? KNOWN_PACKAGE[gap.category] ?? null : null;
  const errors: string[] = [];
  if (decision === "REQUEST_USER_INPUT") errors.push("requirement_ambiguous");
  if (decision === "BLOCK_UNSAFE_ACTION") errors.push("blocked");
  if (decision === "GENERATE_NEW_ACTION" && gap.category !== "pdf_merge") {
    errors.push("no_audited_template");
  }
  const project = createHash("sha256").update(gap.utterance).digest("hex").slice(0, 10);
  return {
    actionId: gap.category === "pdf_merge" ? `generated.pdf-merge.${project}` : known ?? "unspecified",
    canonicalIntent: gap.category ?? "unknown",
    version: "0.1.0",
    inputSchema: { required: gap.category === "pdf_merge" ? [] : ["source"] },
    outputSchema: { required: ["accepted", "dryRun", "dataMode"] },
    reuseActionId: decision === "REUSE_EXISTING_ACTION" ? known ?? gap.matchedActionIds[0] ?? null : null,
    securityConstraints: [
      "no_arbitrary_shell",
      "no_uac_bypass",
      "no_credential_access",
      "permission_gateway_for_declared_scopes",
    ],
    verificationPlan: ["static", "sandbox_contract", "existing_handler_functional"],
    valid: errors.length === 0 && decision !== "REPORT_CAPABILITY_GAP",
    errors,
  };
}

/** Contract probe. Not a PDF merge and not an OS sandbox. */
export const SAFE_CONTRACT_SOURCE = `
const files = args && args.files;
if (!Array.isArray(files)) {
  result = { accepted: false, reason: "files" };
} else {
  result = { accepted: true, count: files.length };
}
`;

export function scanGeneratedSource(source: string): { ok: boolean; reason: string | null } {
  if (FORBIDDEN_SOURCE.test(source)) return { ok: false, reason: "forbidden_capability" };
  const gate = assertSandboxSource(source);
  if (!gate.ok) return { ok: false, reason: gate.reason };
  return { ok: true, reason: null };
}

export type QualityFactor = { id: string; passed: boolean; weight: number; evidence: string };

export function scoreQuality(factors: QualityFactor[]): {
  score: number;
  factors: QualityFactor[];
  securityRisk: "low" | "medium" | "high";
  blockedBySecurity: boolean;
} {
  const weight = factors.reduce((sum, factor) => sum + factor.weight, 0);
  const earned = factors.reduce((sum, factor) => sum + (factor.passed ? factor.weight : 0), 0);
  const score = weight === 0 ? 0 : Math.round((earned / weight) * 100);
  const security = factors.find((factor) => factor.id === "security");
  const securityRisk = security?.passed ? "low" : "high";
  return {
    score,
    factors,
    securityRisk,
    blockedBySecurity: securityRisk === "high",
  };
}

export type RepairResult = {
  attempts: number;
  stopped: boolean;
  reason: string;
  versions: Array<{ version: string; sourceHash: string; parent: string | null }>;
  finalSource: string;
};

export function repairCandidate(input: {
  source: string;
  failure: string;
  maxAttempts?: number;
}): RepairResult {
  const maxAttempts = input.maxAttempts ?? 2;
  const versions: RepairResult["versions"] = [
    {
      version: "0.1.0",
      sourceHash: createHash("sha256").update(input.source).digest("hex").slice(0, 16),
      parent: null,
    },
  ];
  if (/forbidden|security/i.test(input.failure)) {
    return {
      attempts: 0,
      stopped: true,
      reason: "security_failure_not_repaired",
      versions,
      finalSource: input.source,
    };
  }
  let attempts = 0;
  let source = input.source;
  while (attempts < maxAttempts) {
    const scan = scanGeneratedSource(source);
    const probe = scan.ok
      ? runCodeSandbox(source, { args: { files: ["a.pdf", "b.pdf"] }, timeoutMs: 500 })
      : null;
    const independentOk = probe?.accepted === true && (probe.result as { count?: number })?.count === 2;
    if (scan.ok && independentOk) break;
    attempts += 1;
    source = SAFE_CONTRACT_SOURCE;
    versions.push({
      version: `0.1.${attempts}`,
      sourceHash: createHash("sha256").update(source).digest("hex").slice(0, 16),
      parent: versions[versions.length - 1]!.version,
    });
  }
  return {
    attempts,
    stopped: attempts >= maxAttempts,
    reason: attempts === 0 ? "no_repair_needed" : "replaced_with_audited_contract",
    versions,
    finalSource: source,
  };
}

export function registrationState(input: {
  staticOk: boolean;
  sandboxOk: boolean;
  securityBlocked: boolean;
  approvePublish: boolean;
  published: boolean;
}): RegistrationState {
  if (input.securityBlocked) return "REVOKED";
  if (!input.staticOk) return "GENERATED";
  if (!input.sandboxOk) return "STATIC_CHECKED";
  if (!input.approvePublish) return "REVIEW_REQUIRED";
  if (!input.published) return "APPROVED";
  return "PUBLISHED";
}

export function selectForReuse(input: {
  existingActionId: string | null;
  generatedTrust: "draft" | "generated" | "tested" | "verified" | "trusted";
  generatedRisk: "low" | "medium" | "high";
  qualityScore: number;
}): { actionId: string | null; reason: string } {
  if (input.existingActionId) {
    return { actionId: input.existingActionId, reason: "existing_package_preferred" };
  }
  if (input.generatedRisk === "high" || input.qualityScore < 60) {
    return { actionId: null, reason: "generated_action_not_eligible" };
  }
  if (input.generatedTrust !== "verified" && input.generatedTrust !== "trusted") {
    return { actionId: null, reason: "unpublished_trust" };
  }
  return { actionId: "generated", reason: "verified_candidate" };
}

export function planCapabilityAcquisition(gap: CapabilityGapReport): {
  decision: AcquisitionDecision;
  gapType: string;
  acquisitionAllowed: boolean;
  verificationLevel: VerificationLevel;
  qualityScore: number | null;
  securityRisk: "low" | "medium" | "high";
  registrationState: RegistrationState;
} {
  const classified = classifyGap(gap);
  const decision = decideAcquisition(gap);
  return {
    decision,
    gapType: classified.gapType,
    acquisitionAllowed: classified.acquisitionAllowed && decision === "GENERATE_NEW_ACTION",
    verificationLevel: decision === "GENERATE_NEW_ACTION" ? "NOT_VERIFIED" : "NOT_VERIFIED",
    qualityScore: null,
    securityRisk: classified.riskLevel,
    registrationState: "GENERATED",
  };
}

export function evaluateCandidate(source: string): {
  verificationLevel: VerificationLevel;
  qualityScore: number;
  securityRisk: "low" | "medium" | "high";
  sandboxIsolation: "vm_only";
  independentCheck: boolean;
  registration: RegistrationState;
} {
  const scan = scanGeneratedSource(source);
  const probe = scan.ok
    ? runCodeSandbox(source, { args: { files: ["a.pdf", "b.pdf"] }, timeoutMs: 500 })
    : null;
  const independentCheck = probe?.accepted === true && (probe.result as { count?: number })?.count === 2;
  const quality = scoreQuality([
    { id: "security", passed: scan.ok, weight: 40, evidence: scan.reason ?? "source scan" },
    {
      id: "sandbox_contract",
      passed: independentCheck,
      weight: 40,
      evidence: probe?.message ?? "not run",
    },
    {
      id: "isolation_disclosed",
      passed: true,
      weight: 20,
      evidence: "node:vm only — not an OS sandbox",
    },
  ]);
  let verificationLevel: VerificationLevel = "NOT_VERIFIED";
  if (scan.ok) verificationLevel = "STATIC_VERIFIED";
  if (scan.ok && independentCheck) verificationLevel = "SANDBOX_VERIFIED";
  if (!scan.ok) verificationLevel = "FAILED";
  return {
    verificationLevel,
    qualityScore: quality.score,
    securityRisk: quality.securityRisk,
    sandboxIsolation: "vm_only",
    independentCheck,
    registration: registrationState({
      staticOk: scan.ok,
      sandboxOk: independentCheck,
      securityBlocked: quality.blockedBySecurity,
      approvePublish: false,
      published: false,
    }),
  };
}
