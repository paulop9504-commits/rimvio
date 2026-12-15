/**
 * Phase 2.5 — Capability Acquisition (not a new Agent Runtime).
 */

export type CapabilityGapStatus =
  | "available"
  | "composable"
  | "software_missing"
  | "action_missing"
  | "runtime_missing"
  | "verification_missing"
  | "permission_required"
  | "unsupported";

export type AcquisitionStrategy =
  | "existing_hub_action"
  | "action_composition"
  | "local_runtime"
  | "software_acquisition"
  | "action_creation"
  | "none";

export type ActionTrustLevel =
  | "draft"
  | "generated"
  | "tested"
  | "verified"
  | "trusted"
  | "deprecated"
  | "blocked";

export type CapabilityGapReport = {
  utterance: string;
  status: CapabilityGapStatus;
  needs: string[];
  category: string | null;
  matchedActionIds: string[];
  message: string;
  reasons: string[];
};

export type ActionAcquisitionRecord = {
  actionId: string;
  version: string;
  trustLevel: ActionTrustLevel;
  source: "studio_draft" | "hub_existing" | "generated";
  validation: {
    schemaOk: boolean;
    guidelineOk: boolean;
    functionalOk: boolean;
    securityOk: boolean;
    detail: string;
  };
  published: boolean;
  /** Version change invalidates prior verification — never auto-inherit. */
  priorVerificationInherited: false;
};

export type CapabilityAcquisitionResult = {
  accepted: boolean;
  status: CapabilityGapStatus | "resolved" | "partial" | "blocked" | "dry_run";
  message: string;
  dryRun: boolean;
  dataMode: "fixture" | "live";
  gap: CapabilityGapReport;
  strategyTried: AcquisitionStrategy[];
  strategyUsed: AcquisitionStrategy;
  acquisition: ActionAcquisitionRecord | null;
  softwareHint: {
    suggested: boolean;
    category: string | null;
    message: string;
  } | null;
  /** Acquisition alone never completes the user's domain work. */
  userTaskCompleted: false;
  warnings: string[];
  phases: Array<{ id: string; status: string; detail: string }>;
  /** Phase 2.7 decision. Does not replace strategyUsed. */
  engine?: {
    decision: string;
    gapType: string;
    acquisitionAllowed: boolean;
    verificationLevel: string;
    qualityScore: number | null;
    securityRisk: "low" | "medium" | "high";
    registrationState: string;
  };
};
