/**
 * Phase 12 — Action Trust & Governance.
 * Trust Score = quality indicators, NOT a safety certificate.
 * Security policy is separate from quality score.
 */

export type TrustSecurityVerdict =
  | "SAFE_TO_REVIEW"
  | "WARNING"
  | "BLOCKED"
  | "NEEDS_MANUAL_REVIEW";

export type GovernanceState =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "RESTRICTED"
  | "SUSPENDED"
  | "DEPRECATED"
  | "REJECTED";

export type ActionIdentity = {
  actionId: string;
  /** Stable — never rename existing Hub IDs. */
  stableId: string;
  implementationHash: string;
  version: string;
};

export type ActionProvenance = {
  actionId: string;
  version: string;
  creatorId: string | null;
  supplierId: string | null;
  source: "hub" | "knowledge_learning" | "package" | "unknown";
  knowledgeId: string | null;
  aiGenerated: boolean;
  dependencies: string[];
  license: string | null;
  /** Unverified sources must be marked — never invent licenses. */
  licenseVerified: boolean;
  history: Array<{
    at: string;
    kind: "created" | "modified" | "verified" | "approved" | "deployed" | "restricted" | "rolled_back";
    note: string;
    actor?: string;
  }>;
};

export type SecurityFinding = {
  id: string;
  category:
    | "dangerous_command"
    | "file_access"
    | "secret_exposure"
    | "network"
    | "delete"
    | "payment"
    | "escalation"
    | "dependency"
    | "runtime";
  severity: "low" | "medium" | "high" | "critical";
  message: string;
  evidence: string;
};

export type SecurityScanResult = {
  actionId: string;
  version: string;
  verdict: TrustSecurityVerdict;
  findings: SecurityFinding[];
  /** High risk can block despite high Trust Score. */
  blocksDistribution: boolean;
  scannedAt: string;
};

export type QualityScores = {
  schemaCompleteness: number;
  preconditions: number;
  reliability: number;
  verification: number;
  recovery: number;
  runtimeHarnessCompat: number;
  docs: number;
  reproducibility: number;
};

export type ExecutionAnalytics = {
  actionId: string;
  mockRuns: number;
  mockSuccesses: number;
  realRuns: number;
  realSuccesses: number;
  /** Never count unrun as success. */
  unverifiedClaimedSuccesses: number;
  lastRealAt: string | null;
  sampleSize: number;
};

export type TrustWeights = {
  reliability: number;
  verification: number;
  schema: number;
  security: number;
  compatibility: number;
  reproducibility: number;
  docs: number;
};

export const DEFAULT_TRUST_WEIGHTS: TrustWeights = {
  reliability: 0.25,
  verification: 0.2,
  schema: 0.15,
  security: 0.15,
  compatibility: 0.1,
  reproducibility: 0.1,
  docs: 0.05,
};

export type TrustAssessment = {
  actionId: string;
  version: string;
  score: number;
  weights: TrustWeights;
  quality: QualityScores;
  securityVerdict: TrustSecurityVerdict;
  /** Explicit: score is not a safety certificate. */
  safetyCertificate: false;
  sampleSize: number;
  recencyDays: number | null;
  history: Array<{ at: string; score: number; note: string }>;
  reasons: string[];
  assessedAt: string;
};

export type CreatorReputation = {
  creatorId: string;
  score: number;
  actionsAssessed: number;
  incidents: number;
  /** Thin history is not punished. */
  thinHistory: boolean;
  note: string;
};

export type IncidentRecord = {
  id: string;
  actionId: string;
  version: string;
  detectedAt: string;
  scope: string;
  status: "open" | "suspended" | "resolved";
  runtimeBlocked: boolean;
  rollbackVersion: string | null;
  note: string;
  /** Do not force-kill in-flight jobs blindly. */
  preserveInFlight: true;
};

export type GovernanceRecord = {
  actionId: string;
  version: string;
  state: GovernanceState;
  identity: ActionIdentity;
  provenance: ActionProvenance;
  security: SecurityScanResult | null;
  trust: TrustAssessment | null;
  analytics: ExecutionAnalytics;
  incidents: IncidentRecord[];
  stateHistory: Array<{ at: string; state: GovernanceState; reason: string; actor: string }>;
  updatedAt: string;
};
