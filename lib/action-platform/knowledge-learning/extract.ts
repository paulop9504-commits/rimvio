import type {
  ExtractedField,
  KnowledgeExtraction,
  KnowledgeInput,
  KnowledgeFieldProvenance,
} from "@/lib/action-platform/knowledge-learning/types";
import { maskSecretsAndPii } from "@/lib/action-platform/knowledge-learning/redact";

function field<T>(
  value: T | null,
  provenance: KnowledgeFieldProvenance,
  confidence: number,
  notes?: string,
): ExtractedField<T> {
  return { value, provenance, confidence, notes };
}

function linesFrom(body: string, pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = line.match(pattern);
    if (m) hits.push(maskSecretsAndPii(m[1]?.trim() || line.trim()));
  }
  return [...new Set(hits)].slice(0, 12);
}

function bulletLines(body: string): string[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((line) => line.length > 2)
    .slice(0, 16)
    .map(maskSecretsAndPii);
}

/**
 * Deterministic extractor — tags provenance; never stores inference as fact.
 * Weak signals → unknown / needs_confirmation (unconfirmed).
 */
export function extractKnowledge(inputs: KnowledgeInput[]): KnowledgeExtraction {
  const joined = inputs.map((item) => item.body).join("\n");
  const primary = inputs[0];
  const fromDoc = inputs.some((item) => item.kind === "document" || item.kind === "code");
  const fromRun = inputs.some((item) => item.kind === "past_action_run");
  const baseProv: KnowledgeFieldProvenance = fromRun
    ? "observed_from_run"
    : fromDoc
      ? "doc_confirmed"
      : primary?.kind === "nl_description"
        ? "user_stated"
        : "unconfirmed";

  const intentMatch = joined.match(/(?:intent|목적|의도)\s*[:：\-]\s*(.+)/i);
  const domainMatch = joined.match(/(?:domain|도메인)\s*[:：\-]\s*(.+)/i);
  const targetMatch = joined.match(/(?:target|대상|목표)\s*[:：\-]\s*(.+)/i);

  const intentText = intentMatch?.[1]?.trim() || primary?.title || null;
  const domainText =
    domainMatch?.[1]?.trim() ||
    (/\bpaint|그림판|mspaint\b/i.test(joined)
      ? "desktop.paint"
      : /\bexcel|xlsx|스프레드시트\b/i.test(joined)
        ? "office.spreadsheet"
        : /\bfile|파일\b/i.test(joined)
          ? "workspace.file"
          : null);

  const procedure =
    linesFrom(joined, /(?:step|단계|절차)\s*\d*\s*[:：\-]\s*(.+)/i).length > 0
      ? linesFrom(joined, /(?:step|단계|절차)\s*\d*\s*[:：\-]\s*(.+)/i)
      : bulletLines(joined).slice(0, 8);

  const permissions = linesFrom(joined, /(?:permission|권한)\s*[:：\-]\s*(.+)/i);
  if (/\bdelete|삭제|shutdown|종료\b/i.test(joined) && permissions.length === 0) {
    permissions.push("needs_confirmation:destructive");
  }

  const verification = linesFrom(joined, /(?:verify|verification|검증)\s*[:：\-]\s*(.+)/i);
  const recovery = joined.match(/(?:recovery|복구)\s*[:：\-]\s*(.+)/i)?.[1]?.trim() ?? null;

  const weak = (value: string | null) => !value || value.length < 3;

  return {
    intent: field(
      intentText ? maskSecretsAndPii(intentText) : null,
      intentText ? baseProv : "unconfirmed",
      intentText ? (intentMatch ? 0.85 : 0.55) : 0.2,
      weak(intentText) ? "needs_confirmation" : undefined,
    ),
    domain: field(
      domainText,
      domainMatch ? baseProv : domainText ? "ai_inferred" : "unconfirmed",
      domainMatch ? 0.85 : domainText ? 0.45 : 0.15,
      domainMatch ? undefined : "ai_inferred — not fact",
    ),
    target: field(
      targetMatch?.[1] ? maskSecretsAndPii(targetMatch[1].trim()) : null,
      targetMatch ? baseProv : "unconfirmed",
      targetMatch ? 0.8 : 0.2,
    ),
    inputs: field(
      linesFrom(joined, /(?:input|입력)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.5,
    ),
    preconditions: field(
      linesFrom(joined, /(?:precondition|전제)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.5,
    ),
    businessRules: field(
      linesFrom(joined, /(?:rule|규칙)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.5,
    ),
    procedure: field(procedure, procedure.length ? baseProv : "unconfirmed", procedure.length ? 0.6 : 0.2),
    expectedEffects: field(
      linesFrom(joined, /(?:effect|결과|효과)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.5,
    ),
    stateTransitions: field(
      linesFrom(joined, /(?:state|상태)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.4,
    ),
    outputs: field(
      linesFrom(joined, /(?:output|출력)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.5,
    ),
    exceptions: field(
      linesFrom(joined, /(?:exception|예외|error)\s*[:：\-]\s*(.+)/i),
      baseProv,
      0.4,
    ),
    permissions: field(
      permissions.length ? permissions : null,
      permissions.some((p) => p.startsWith("needs_confirmation")) ? "unconfirmed" : baseProv,
      permissions.length ? 0.55 : 0.2,
    ),
    verificationCriteria: field(
      verification.length ? verification : ["evidence_required", "schema_valid"],
      verification.length ? baseProv : "ai_inferred",
      verification.length ? 0.7 : 0.4,
      verification.length ? undefined : "default criteria — not user-stated fact",
    ),
    recoveryStrategy: field(
      recovery ? maskSecretsAndPii(recovery) : "self_correct_then_request_approval",
      recovery ? baseProv : "ai_inferred",
      recovery ? 0.7 : 0.35,
      recovery ? undefined : "ai_inferred — not fact",
    ),
  };
}

export function needsConfirmationFields(extraction: KnowledgeExtraction): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(extraction)) {
    const fieldValue = value as ExtractedField<unknown>;
    if (fieldValue.provenance === "ai_inferred" || fieldValue.provenance === "unconfirmed" || fieldValue.confidence < 0.5) {
      out.push(key);
    }
    if (fieldValue.notes?.includes("needs_confirmation")) out.push(key);
  }
  return [...new Set(out)];
}
