/**
 * Phase 14 — Action Network & Ecosystem Economy.
 *
 * Creator -> Studio -> Standard -> Verification -> Hub Publishing -> Agent Discovery -> Composition
 *   -> Execution -> Verification -> Usage Attribution -> Billing -> Revenue Sharing -> Payout.
 *
 * Honesty contract: no payment provider is connected in this repo. Every charge / payout carries a
 * `providerMode`; only `live` (a connected provider confirmed it) may be shown as captured / paid.
 */

/* ---------- actors ---------- */

export type NetworkRole = "user" | "creator" | "reviewer" | "operator" | "system";

export type NetworkActor = {
  /** Supabase auth user id (or a test id). */
  userId: string;
  roles: NetworkRole[];
};

/* ---------- 14-A creators & publishing ---------- */

export type CreatorKind = "INDIVIDUAL" | "DEVELOPER" | "EXPERT" | "ORGANIZATION";
export const CREATOR_KINDS: readonly CreatorKind[] = ["INDIVIDUAL", "DEVELOPER", "EXPERT", "ORGANIZATION"];

export type CreatorRecord = {
  id: string;
  userId: string;
  kind: CreatorKind;
  displayName: string;
  bio: string;
  links: string[];
  status: "active" | "suspended";
  tosVersion: string;
  tosAcceptedAt: string;
  tosHash: string;
  /** Minimal tax profile only: no tax id, no bank data. */
  taxCountry: string | null;
  taxStatus: "unknown" | "individual" | "business" | "exempt";
  createdAt: string;
  updatedAt: string;
};

export type PublicationState =
  | "DRAFT"
  | "VALIDATING"
  | "UNDER_REVIEW"
  | "VERIFIED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "RESTRICTED"
  | "SUSPENDED"
  | "DEPRECATED";

export const PUBLICATION_TRANSITIONS: Record<PublicationState, PublicationState[]> = {
  DRAFT: ["VALIDATING"],
  VALIDATING: ["UNDER_REVIEW", "REJECTED", "DRAFT"],
  UNDER_REVIEW: ["VERIFIED", "REJECTED", "DRAFT"],
  VERIFIED: ["APPROVED", "REJECTED", "UNDER_REVIEW"],
  APPROVED: ["PUBLISHED", "REJECTED"],
  PUBLISHED: ["RESTRICTED", "SUSPENDED", "DEPRECATED"],
  RESTRICTED: ["PUBLISHED", "SUSPENDED", "DEPRECATED"],
  SUSPENDED: ["RESTRICTED", "PUBLISHED", "DEPRECATED"],
  DEPRECATED: [],
  REJECTED: ["DRAFT"],
};

export type ChecklistItem = {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  /** blocking items must pass before VALIDATING -> UNDER_REVIEW. */
  blocking: boolean;
};

export type VerificationEvidence = {
  /** Real executeAction run on the manifest's testInput. */
  executionId: string | null;
  evidenceId: string | null;
  verified: boolean;
  outcome: "succeeded" | "partial" | "failed" | "not_run";
  dataMode: "fixture" | "live" | null;
  at: string;
  detail: string;
};

export type PublicationRecord = {
  id: string;
  actionId: string;
  version: string;
  creatorId: string;
  state: PublicationState;
  /** sha256 of the canonical manifest. Fixed at submission; published versions are immutable. */
  manifestHash: string;
  manifest: Record<string, unknown>;
  checklist: ChecklistItem[];
  verification: VerificationEvidence | null;
  review: { reviewerId: string; decision: "approve" | "reject"; note: string; at: string } | null;
  governanceState: string | null;
  securityVerdict: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
};

/* ---------- 14-B licensing & pricing ---------- */

export type LicenseKind =
  | "FREE"
  | "PAID_PER_EXECUTION"
  | "SUBSCRIPTION"
  | "ENTERPRISE_LICENSE"
  | "PRIVATE"
  | "CUSTOM";

export const LICENSE_KINDS: readonly LicenseKind[] = [
  "FREE",
  "PAID_PER_EXECUTION",
  "SUBSCRIPTION",
  "ENTERPRISE_LICENSE",
  "PRIVATE",
  "CUSTOM",
];

export type LicenseRecord = {
  id: string;
  actionId: string;
  version: string;
  creatorId: string;
  kind: LicenseKind;
  commercialUse: boolean;
  redistribution: boolean;
  modification: boolean;
  /** Free text scope, e.g. regions or org names. */
  scope: string;
  termDays: number | null;
  validFrom: string;
  validUntil: string | null;
  termsText: string;
  termsHash: string;
  /** PRIVATE: only these user ids may run it. */
  allowedUserIds: string[];
  createdAt: string;
};

export type PriceUnit = "per_execution" | "per_month" | "flat";

export type PricePlan = {
  id: string;
  actionId: string;
  creatorId: string;
  /** Monotonic per action. Executions keep the plan id they ran under. */
  priceVersion: number;
  currency: string;
  unit: PriceUnit;
  amountMinor: number;
  minMinor: number;
  maxMinor: number;
  effectiveFrom: string;
  supersedesId: string | null;
  createdAt: string;
};

/* ---------- 14-C usage attribution ---------- */

export type FailurePolicy = "never_bill_failed" | "bill_partial" | "bill_if_unverified_ran";

export type UsageEvent = {
  id: string;
  /** user + plan + node + attempt-independent key. Replays return the original row. */
  idempotencyKey: string;
  userId: string;
  executionId: string | null;
  planId: string | null;
  nodeId: string | null;
  actionId: string;
  actionVersion: string;
  creatorId: string;
  licenseId: string | null;
  pricePlanId: string | null;
  execStatus: "succeeded" | "partial" | "failed" | "blocked";
  verifyStatus: "verified" | "unverified" | "not_run";
  quantity: number;
  /** "success" and "billable" are different questions. */
  billable: boolean;
  billableReason: string;
  amountMinor: number;
  currency: string;
  chargeId: string | null;
  createdAt: string;
};

/* ---------- 14-D billing & revenue ---------- */

export type ChargeStatus =
  | "PENDING"
  | "AUTHORIZED"
  | "CAPTURED"
  | "FAILED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED"
  | "VOIDED";

export const CHARGE_TRANSITIONS: Record<ChargeStatus, ChargeStatus[]> = {
  PENDING: ["AUTHORIZED", "FAILED", "VOIDED"],
  AUTHORIZED: ["CAPTURED", "VOIDED", "FAILED"],
  CAPTURED: ["REFUNDED", "PARTIALLY_REFUNDED"],
  PARTIALLY_REFUNDED: ["REFUNDED", "PARTIALLY_REFUNDED"],
  REFUNDED: [],
  FAILED: [],
  VOIDED: [],
};

/**
 * simulated     = in-repo adapter that moves no money.
 * not_connected = no provider configured; nothing was attempted.
 * live          = a connected provider confirmed it (webhook-verified).
 */
export type ProviderMode = "simulated" | "not_connected" | "live";

export type ChargeRecord = {
  id: string;
  usageId: string;
  userId: string;
  creatorId: string;
  actionId: string;
  status: ChargeStatus;
  amountMinor: number;
  capturedMinor: number;
  refundedMinor: number;
  currency: string;
  provider: string;
  providerMode: ProviderMode;
  providerRef: string | null;
  approvalId: string | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
};

export type LedgerKind =
  | "capture"
  | "processor_fee"
  | "refund"
  | "deduction"
  | "adjustment"
  | "reversal"
  | "settlement_creator"
  | "settlement_platform"
  | "payout";

export type LedgerEntry = {
  id: string;
  journalId: string;
  seq: number;
  account: string;
  /** Signed integer minor units. A journal's entries always sum to 0. */
  amountMinor: number;
  currency: string;
  kind: LedgerKind;
  mode: ProviderMode;
  chargeId: string | null;
  usageId: string | null;
  creatorId: string | null;
  actionId: string | null;
  refEntryId: string | null;
  period: string;
  idempotencyKey: string;
  meta: Record<string, unknown>;
  createdAt: string;
};

export type SplitPolicy = {
  id: string;
  scope: "global" | "creator" | "action";
  scopeId: string;
  version: number;
  creatorBps: number;
  platformBps: number;
  effectiveFrom: string;
  createdBy: string;
  createdAt: string;
};

export type SettlementRecord = {
  id: string;
  creatorId: string;
  actionId: string;
  period: string;
  currency: string;
  mode: ProviderMode;
  grossMinor: number;
  refundsMinor: number;
  feesMinor: number;
  deductionsMinor: number;
  netMinor: number;
  creatorMinor: number;
  platformMinor: number;
  policyId: string;
  state: "SETTLED" | "ON_HOLD";
  holdReason: string | null;
  journalId: string | null;
  createdAt: string;
};

/* ---------- 14-G disputes & payouts ---------- */

export type DisputeType =
  | "FAILED_RUN"
  | "QUALITY"
  | "VERIFICATION_ERROR"
  | "WRONG_BILLING"
  | "DUPLICATE_BILLING"
  | "LICENSE_VIOLATION"
  | "IP_CLAIM"
  | "SECURITY";

export const DISPUTE_TYPES: readonly DisputeType[] = [
  "FAILED_RUN",
  "QUALITY",
  "VERIFICATION_ERROR",
  "WRONG_BILLING",
  "DUPLICATE_BILLING",
  "LICENSE_VIOLATION",
  "IP_CLAIM",
  "SECURITY",
];

export type DisputeStatus = "OPEN" | "INVESTIGATING" | "RESOLVED_REFUND" | "RESOLVED_NO_ACTION" | "RESOLVED_RESTRICTED" | "REJECTED";

export type DisputeRecord = {
  id: string;
  type: DisputeType;
  status: DisputeStatus;
  filedBy: string;
  usageId: string | null;
  chargeId: string | null;
  executionId: string | null;
  creatorId: string | null;
  actionId: string | null;
  evidenceRefs: string[];
  description: string;
  resolution: { by: string; note: string; refundMinor: number; adjustmentEntryIds: string[]; at: string } | null;
  createdAt: string;
  updatedAt: string;
};

export type PayoutStatus = "NOT_ELIGIBLE" | "PENDING" | "APPROVED" | "PROCESSING" | "PAID" | "FAILED" | "ON_HOLD";

export type PayoutRecord = {
  id: string;
  creatorId: string;
  currency: string;
  mode: ProviderMode;
  status: PayoutStatus;
  amountMinor: number;
  thresholdMinor: number;
  requestedBy: string;
  approvedBy: string | null;
  providerRef: string | null;
  failureReason: string | null;
  holdReason: string | null;
  statement: Record<string, unknown>;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
};
