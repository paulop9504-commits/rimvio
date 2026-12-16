/**
 * Phase 11 — Action Learning & Knowledge Extraction types.
 * Knowledge ≠ Action ≠ Code ≠ Harness ≠ Runtime ≠ Verification.
 * Not model re-training — structured accumulation only.
 */

export type KnowledgeSourceKind =
  | "nl_description"
  | "document"
  | "code"
  | "sample_data"
  | "past_action_run"
  | "step_demo";

export type KnowledgeFieldProvenance =
  | "user_stated"
  | "doc_confirmed"
  | "observed_from_run"
  | "ai_inferred"
  | "unconfirmed";

export type KnowledgeJobStatus =
  | "QUEUED"
  | "EXTRACTING"
  | "STRUCTURING"
  | "GENERATING"
  | "TESTING"
  | "VERIFYING"
  | "WAITING_FOR_APPROVAL"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type KnowledgeLifecycleStatus =
  | "DRAFT"
  | "NEEDS_REVIEW"
  | "TESTING"
  | "VERIFIED"
  | "FAILED"
  | "APPROVED"
  | "PUBLISHED";

export type KnowledgeInput = {
  id: string;
  projectId: string;
  kind: KnowledgeSourceKind;
  title: string;
  /** Raw text/body — secrets stripped before persist. */
  body: string;
  /** Optional structured sample (already redacted). */
  sample?: Record<string, unknown> | null;
  /** Past Action run reference (execution/evidence ids only). */
  runRef?: { actionId?: string; executionId?: string; evidenceId?: string } | null;
  createdAt: string;
  createdBy: string | null;
};

export type ExtractedField<T = string> = {
  value: T | null;
  provenance: KnowledgeFieldProvenance;
  confidence: number;
  notes?: string;
};

export type KnowledgeExtraction = {
  intent: ExtractedField;
  domain: ExtractedField;
  target: ExtractedField;
  inputs: ExtractedField<string[]>;
  preconditions: ExtractedField<string[]>;
  businessRules: ExtractedField<string[]>;
  procedure: ExtractedField<string[]>;
  expectedEffects: ExtractedField<string[]>;
  stateTransitions: ExtractedField<string[]>;
  outputs: ExtractedField<string[]>;
  exceptions: ExtractedField<string[]>;
  permissions: ExtractedField<string[]>;
  verificationCriteria: ExtractedField<string[]>;
  recoveryStrategy: ExtractedField;
};

export type ActionCandidate = {
  id: string;
  title: string;
  summary: string;
  reuseActionId: string | null;
  reuseReason: string | null;
  extractionRef: string;
  knowledgeIds: string[];
  metadata: {
    intent: string;
    domain: string;
    permissions: string[];
    sideEffects: string[];
  };
  inputSchemaDraft: Record<string, unknown>;
  outputSchemaDraft: Record<string, unknown>;
  harnessBinding: string | null;
  harnessCandidate: string | null;
  runtimeRequirements: string[];
  dependencies: string[];
  generatedCode: string | null;
  generatedTests: string | null;
  lifecycle: KnowledgeLifecycleStatus;
  needsConfirmation: string[];
};

export type KnowledgeVersion = {
  version: string;
  sourceRefs: string[];
  contentHash: string;
  history: Array<{
    at: string;
    kind: "created" | "modified" | "verified" | "approved" | "published" | "failed";
    note: string;
  }>;
  relatedActionIds: string[];
  relatedHarnessIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeRecord = {
  id: string;
  projectId: string;
  /** Owner (Supabase auth user) when known — drives RLS owner-read. */
  userId?: string | null;
  title: string;
  inputs: KnowledgeInput[];
  extraction: KnowledgeExtraction | null;
  candidates: ActionCandidate[];
  /** Many-to-many Knowledge ↔ Action links. */
  actionLinks: Array<{ knowledgeId: string; actionCandidateId: string; relation: "derived_from" | "implements" }>;
  lifecycle: KnowledgeLifecycleStatus;
  version: KnowledgeVersion;
  jobStatus: KnowledgeJobStatus;
  evidenceRefs: string[];
  mockTestResult: { ok: boolean; detail: string } | null;
  realTestResult: { ok: boolean; detail: string; skipped?: boolean; reason?: string } | null;
  approval: { status: "pending" | "approved" | "rejected"; at: string | null; note: string | null };
  publishedActionId: string | null;
  publishedVersion: string | null;
  message: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
};

