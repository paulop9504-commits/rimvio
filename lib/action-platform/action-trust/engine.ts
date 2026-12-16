/**
 * Phase 12 — Trust & Governance engine (quality indicators ≠ safety certificate).
 */
import { createHash } from "node:crypto";
import { assessCommand } from "@/lib/action-platform/coding-agent/foundation";
import type { ActionManifest } from "@/lib/action-platform/types";
import {
  DEFAULT_TRUST_WEIGHTS,
  type ActionIdentity,
  type ActionProvenance,
  type CreatorReputation,
  type ExecutionAnalytics,
  type GovernanceRecord,
  type GovernanceState,
  type IncidentRecord,
  type QualityScores,
  type SecurityFinding,
  type SecurityScanResult,
  type TrustAssessment,
  type TrustSecurityVerdict,
  type TrustWeights,
} from "@/lib/action-platform/action-trust/types";
import { newId } from "@/lib/action-platform/store";

export function buildActionIdentity(manifest: ActionManifest, implSource = ""): ActionIdentity {
  return {
    actionId: manifest.id,
    stableId: manifest.id,
    implementationHash: createHash("sha256")
      .update(`${manifest.id}@${manifest.version}\n${implSource}\n${JSON.stringify(manifest.steps)}`)
      .digest("hex")
      .slice(0, 16),
    version: manifest.version,
  };
}

export function buildProvenance(input: {
  manifest: ActionManifest;
  source?: ActionProvenance["source"];
  knowledgeId?: string | null;
  aiGenerated?: boolean;
  license?: string | null;
  licenseVerified?: boolean;
}): ActionProvenance {
  const meta = input.manifest.metadata as Record<string, unknown> | undefined;
  return {
    actionId: input.manifest.id,
    version: input.manifest.version,
    creatorId: typeof meta?.creatorId === "string" ? meta.creatorId : null,
    supplierId: typeof meta?.supplierId === "string" ? meta.supplierId : null,
    source: input.source ?? (input.knowledgeId ? "knowledge_learning" : "hub"),
    knowledgeId: input.knowledgeId ?? (typeof meta?.knowledgeId === "string" ? meta.knowledgeId : null),
    aiGenerated: Boolean(input.aiGenerated ?? meta?.aiGenerated),
    dependencies: [],
    license: input.license ?? null,
    licenseVerified: Boolean(input.licenseVerified),
    history: [
      {
        at: new Date().toISOString(),
        kind: "created",
        note: input.licenseVerified ? "license verified" : "license unverified — not invented",
      },
    ],
  };
}

export function scanActionSecurity(manifest: ActionManifest, extraText = ""): SecurityScanResult {
  const findings: SecurityFinding[] = [];
  const blob = `${JSON.stringify(manifest)}\n${extraText}`;

  if (/rm\s+-rf|format\b|shutdown\b|diskpart|reg\s+delete/i.test(blob)) {
    findings.push({
      id: newId("sec"),
      category: "dangerous_command",
      severity: "critical",
      message: "Dangerous command pattern detected",
      evidence: "static pattern match",
    });
  }
  if (/api[_-]?key|password\s*=|BEGIN RSA PRIVATE KEY/i.test(blob)) {
    findings.push({
      id: newId("sec"),
      category: "secret_exposure",
      severity: "high",
      message: "Possible secret material in Action payload",
      evidence: "static secret pattern",
    });
  }
  if (/payment|checkout|billing/i.test(blob) && !manifest.permissions.some((p) => p.id.includes("payment"))) {
    findings.push({
      id: newId("sec"),
      category: "payment",
      severity: "high",
      message: "Payment-related content without payment permission",
      evidence: "permission gap",
    });
  }
  for (const perm of manifest.permissions) {
    if (perm.destructive || perm.risk === "critical") {
      findings.push({
        id: newId("sec"),
        category: "delete",
        severity: perm.risk === "critical" ? "critical" : "high",
        message: `Destructive/high-risk permission: ${perm.id}`,
        evidence: perm.label,
      });
    }
  }
  if (manifest.runtimeRequirements?.network) {
    findings.push({
      id: newId("sec"),
      category: "network",
      severity: "medium",
      message: "Network runtime required",
      evidence: "runtimeRequirements.network",
    });
  }
  // Static scan ≠ safe — even clean scans stay reviewable.
  let verdict: TrustSecurityVerdict = "SAFE_TO_REVIEW";
  if (findings.some((f) => f.severity === "critical")) verdict = "BLOCKED";
  else if (findings.some((f) => f.severity === "high")) verdict = "NEEDS_MANUAL_REVIEW";
  else if (findings.some((f) => f.severity === "medium")) verdict = "WARNING";

  return {
    actionId: manifest.id,
    version: manifest.version,
    verdict,
    findings,
    blocksDistribution: verdict === "BLOCKED" || verdict === "NEEDS_MANUAL_REVIEW",
    scannedAt: new Date().toISOString(),
  };
}

export function evaluateQuality(input: {
  manifest: ActionManifest;
  analytics: ExecutionAnalytics;
  hasVerificationEvidence: boolean;
  hasRecovery: boolean;
  hasDocs: boolean;
  harnessCompatible: boolean;
}): QualityScores {
  const schemaCompleteness =
    input.manifest.inputSchema && input.manifest.outputSchema ? 80 : 20;
  const preconditions = Array.isArray((input.manifest as { preconditions?: unknown }).preconditions)
    ? 70
    : 40;
  const reliability =
    input.analytics.sampleSize === 0
      ? 0
      : Math.round(
          (100 * (input.analytics.realSuccesses + input.analytics.mockSuccesses)) /
            Math.max(1, input.analytics.realRuns + input.analytics.mockRuns),
        );
  const verification = input.hasVerificationEvidence ? 85 : 0;
  const recovery = input.hasRecovery ? 70 : 25;
  const runtimeHarnessCompat = input.harnessCompatible ? 80 : 30;
  const docs = input.hasDocs ? 70 : 20;
  const reproducibility =
    input.analytics.realRuns > 0 ? Math.min(90, 40 + input.analytics.sampleSize * 5) : 15;
  return {
    schemaCompleteness,
    preconditions,
    reliability,
    verification,
    recovery,
    runtimeHarnessCompat,
    docs,
    reproducibility,
  };
}

export function emptyAnalytics(actionId: string): ExecutionAnalytics {
  return {
    actionId,
    mockRuns: 0,
    mockSuccesses: 0,
    realRuns: 0,
    realSuccesses: 0,
    unverifiedClaimedSuccesses: 0,
    lastRealAt: null,
    sampleSize: 0,
  };
}

export function recordExecutionOutcome(
  analytics: ExecutionAnalytics,
  outcome: { mock: boolean; success: boolean; ran: boolean },
): ExecutionAnalytics {
  const next = { ...analytics };
  if (!outcome.ran) {
    // Never count unrun as success.
    next.unverifiedClaimedSuccesses += outcome.success ? 1 : 0;
    return next;
  }
  if (outcome.mock) {
    next.mockRuns += 1;
    if (outcome.success) next.mockSuccesses += 1;
  } else {
    next.realRuns += 1;
    if (outcome.success) next.realSuccesses += 1;
    next.lastRealAt = new Date().toISOString();
  }
  next.sampleSize = next.mockRuns + next.realRuns;
  return next;
}

export function assessTrust(input: {
  manifest: ActionManifest;
  quality: QualityScores;
  security: SecurityScanResult;
  analytics: ExecutionAnalytics;
  weights?: TrustWeights;
  previous?: TrustAssessment | null;
}): TrustAssessment {
  const weights = input.weights ?? DEFAULT_TRUST_WEIGHTS;
  const securityScore =
    input.security.verdict === "BLOCKED"
      ? 0
      : input.security.verdict === "NEEDS_MANUAL_REVIEW"
        ? 35
        : input.security.verdict === "WARNING"
          ? 60
          : 85;

  // No high scores without evidence.
  let reliability = input.quality.reliability;
  let verification = input.quality.verification;
  if (input.analytics.sampleSize < 3) {
    reliability = Math.min(reliability, 45);
  }
  if (verification > 0 && input.analytics.realRuns === 0 && input.analytics.mockRuns === 0) {
    verification = Math.min(verification, 20);
  }

  const raw =
    reliability * weights.reliability +
    verification * weights.verification +
    input.quality.schemaCompleteness * weights.schema +
    securityScore * weights.security +
    input.quality.runtimeHarnessCompat * weights.compatibility +
    input.quality.reproducibility * weights.reproducibility +
    input.quality.docs * weights.docs;

  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const reasons: string[] = [
    `reliability=${reliability}`,
    `verification=${verification}`,
    `securityVerdict=${input.security.verdict}`,
    `sampleSize=${input.analytics.sampleSize}`,
    "Trust Score is a quality indicator — NOT a safety certificate",
  ];
  if (input.security.blocksDistribution) {
    reasons.push("security policy blocks distribution independent of score");
  }

  const history = [...(input.previous?.history ?? [])];
  history.push({ at: new Date().toISOString(), score, note: reasons.slice(0, 3).join("; ") });
  if (history.length > 40) history.splice(0, history.length - 40);

  const recencyDays = input.analytics.lastRealAt
    ? Math.max(0, Math.round((Date.now() - Date.parse(input.analytics.lastRealAt)) / 86_400_000))
    : null;

  return {
    actionId: input.manifest.id,
    version: input.manifest.version,
    score,
    weights,
    quality: { ...input.quality, reliability, verification },
    securityVerdict: input.security.verdict,
    safetyCertificate: false,
    sampleSize: input.analytics.sampleSize,
    recencyDays,
    history,
    reasons,
    assessedAt: new Date().toISOString(),
  };
}

/** Single source of truth for legal governance moves — the API exposes it so the UI never re-derives it. */
export const GOVERNANCE_TRANSITIONS: Record<GovernanceState, GovernanceState[]> = {
  DRAFT: ["IN_REVIEW", "REJECTED"],
  IN_REVIEW: ["APPROVED", "RESTRICTED", "REJECTED", "DRAFT"],
  APPROVED: ["RESTRICTED", "SUSPENDED", "DEPRECATED"],
  RESTRICTED: ["APPROVED", "SUSPENDED", "REJECTED"],
  SUSPENDED: ["RESTRICTED", "APPROVED", "REJECTED"],
  DEPRECATED: ["REJECTED"],
  REJECTED: ["DRAFT"],
};

export function transitionGovernance(input: {
  record: GovernanceRecord;
  next: GovernanceState;
  reason: string;
  actor: string;
}): GovernanceRecord {
  if (!GOVERNANCE_TRANSITIONS[input.record.state].includes(input.next)) {
    throw new Error(`invalid governance transition ${input.record.state} → ${input.next}`);
  }
  input.record.state = input.next;
  input.record.stateHistory.push({
    at: new Date().toISOString(),
    state: input.next,
    reason: input.reason,
    actor: input.actor,
  });
  input.record.updatedAt = new Date().toISOString();
  return input.record;
}

export function detectBreakingSchemaChange(
  previous: ActionManifest,
  next: ActionManifest,
): { breaking: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const prevReq = new Set(previous.inputSchema?.required ?? []);
  const nextReq = new Set(next.inputSchema?.required ?? []);
  for (const key of nextReq) {
    if (!prevReq.has(key) && !(key in (previous.inputSchema?.properties ?? {}))) {
      reasons.push(`new required input ${key}`);
    }
  }
  for (const key of Object.keys(previous.inputSchema?.properties ?? {})) {
    if (!(key in (next.inputSchema?.properties ?? {}))) reasons.push(`removed input ${key}`);
  }
  if (previous.version === next.version) reasons.push("version not bumped — overwrite forbidden");
  return { breaking: reasons.length > 0, reasons };
}

export function creatorReputation(input: {
  creatorId: string;
  assessments: TrustAssessment[];
  incidents: number;
}): CreatorReputation {
  const thin = input.assessments.length < 3;
  if (thin) {
    return {
      creatorId: input.creatorId,
      score: 50,
      actionsAssessed: input.assessments.length,
      incidents: input.incidents,
      thinHistory: true,
      note: "thin history — not punished; separate from Action trust",
    };
  }
  const avg = Math.round(
    input.assessments.reduce((sum, row) => sum + row.score, 0) / input.assessments.length,
  );
  const score = Math.max(0, Math.min(100, avg - input.incidents * 10));
  return {
    creatorId: input.creatorId,
    score,
    actionsAssessed: input.assessments.length,
    incidents: input.incidents,
    thinHistory: false,
    note: "reputation from quality assessments — not download volume",
  };
}

export function openIncident(input: {
  actionId: string;
  version: string;
  scope: string;
  note: string;
  rollbackVersion?: string | null;
}): IncidentRecord {
  return {
    id: newId("inc"),
    actionId: input.actionId,
    version: input.version,
    detectedAt: new Date().toISOString(),
    scope: input.scope,
    status: "open",
    runtimeBlocked: true,
    rollbackVersion: input.rollbackVersion ?? null,
    note: input.note,
    preserveInFlight: true,
  };
}

export function createGovernanceRecord(input: {
  manifest: ActionManifest;
  provenance?: Partial<ActionProvenance>;
  implSource?: string;
}): GovernanceRecord {
  const identity = buildActionIdentity(input.manifest, input.implSource);
  const provenance = {
    ...buildProvenance({ manifest: input.manifest }),
    ...input.provenance,
    actionId: input.manifest.id,
    version: input.manifest.version,
  } as ActionProvenance;
  return {
    actionId: input.manifest.id,
    version: input.manifest.version,
    state: "DRAFT",
    identity,
    provenance,
    security: null,
    trust: null,
    analytics: emptyAnalytics(input.manifest.id),
    incidents: [],
    stateHistory: [
      { at: new Date().toISOString(), state: "DRAFT", reason: "registered", actor: "system" },
    ],
    updatedAt: new Date().toISOString(),
  };
}

export function runFullTrustPipeline(input: {
  manifest: ActionManifest;
  record?: GovernanceRecord;
  hasVerificationEvidence?: boolean;
  hasDocs?: boolean;
  harnessCompatible?: boolean;
  implSource?: string;
}): GovernanceRecord {
  const record =
    input.record ??
    createGovernanceRecord({ manifest: input.manifest, implSource: input.implSource });
  record.security = scanActionSecurity(input.manifest, input.implSource);
  const quality = evaluateQuality({
    manifest: input.manifest,
    analytics: record.analytics,
    hasVerificationEvidence: Boolean(input.hasVerificationEvidence),
    hasRecovery: Boolean(input.manifest.recovery),
    hasDocs: Boolean(input.hasDocs ?? input.manifest.description),
    harnessCompatible: input.harnessCompatible ?? true,
  });
  record.trust = assessTrust({
    manifest: input.manifest,
    quality,
    security: record.security,
    analytics: record.analytics,
    previous: record.trust,
  });
  record.updatedAt = new Date().toISOString();
  return record;
}

/** Permission Gate helper — high risk security blocks even with high trust. */
export function distributionAllowed(record: GovernanceRecord): { allow: boolean; reason: string } {
  if (record.state === "SUSPENDED" || record.state === "REJECTED") {
    return { allow: false, reason: `governance ${record.state}` };
  }
  if (record.state === "RESTRICTED") {
    return { allow: false, reason: "RESTRICTED — limited distribution only" };
  }
  if (record.security?.blocksDistribution) {
    return { allow: false, reason: `security ${record.security.verdict} blocks independent of trust score` };
  }
  if (record.incidents.some((incident) => incident.status === "open" && incident.runtimeBlocked)) {
    return { allow: false, reason: "open incident runtime block (in-flight jobs preserved)" };
  }
  if (record.state !== "APPROVED") return { allow: false, reason: `state ${record.state}` };
  return { allow: true, reason: "approved and security clear" };
}

export function scanProcedureLine(command: string): SecurityFinding | null {
  const assessed = assessCommand(command);
  if (assessed.decision === "block") {
    return {
      id: newId("sec"),
      category: "dangerous_command",
      severity: "critical",
      message: assessed.reason,
      evidence: command.slice(0, 120),
    };
  }
  return null;
}
