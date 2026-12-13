import type { UnifiedResourceType } from "@/lib/unified-resource/types";
import { consumeModeForType } from "@/lib/unified-resource/types";

export type DiscoveryWeights = {
  intent: number;
  domain: number;
  type: number;
  quality: number;
  verification: number;
  runtime: number;
  freshness: number;
};

export const DEFAULT_DISCOVERY_WEIGHTS: DiscoveryWeights = {
  intent: 0.28,
  domain: 0.12,
  type: 0.18,
  quality: 0.1,
  verification: 0.14,
  runtime: 0.12,
  freshness: 0.06,
};

export type DiscoveryCandidate = {
  fileKey: string;
  title: string;
  description: string;
  resourceType: string;
  status: string;
  visibility: string;
  version: string;
  verificationStatus: string | null;
  purpose: string | null;
  updatedAt: string;
};

export type ScoredHit = DiscoveryCandidate & {
  score: number;
  consumeMode: string;
  executable: boolean;
  reasons: string[];
};

const TYPE_HINTS: Array<{ re: RegExp; types: UnifiedResourceType[] }> = [
  { re: /중고|에어팟|상품|listing|airpods/i, types: ["product"] },
  { re: /서비스|외주|컨설팅/i, types: ["service"] },
  { re: /엑셀|excel|공식|formula|수익률|roe|per/i, types: ["data", "action"] },
  { re: /지식|가이드|문서/i, types: ["knowledge"] },
];

export function classifyTypesFromUtterance(utterance: string): UnifiedResourceType[] {
  const hits = new Set<UnifiedResourceType>();
  for (const row of TYPE_HINTS) {
    if (row.re.test(utterance)) row.types.forEach((t) => hits.add(t));
  }
  return [...hits];
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(a.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1));
  const tb = new Set(b.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1));
  if (ta.size === 0) return 0;
  let n = 0;
  for (const t of ta) if (tb.has(t)) n += 1;
  return n / ta.size;
}

export function scoreCandidate(
  utterance: string,
  candidate: DiscoveryCandidate,
  weights: DiscoveryWeights = DEFAULT_DISCOVERY_WEIGHTS,
): ScoredHit {
  const wanted = classifyTypesFromUtterance(utterance);
  const hay = `${candidate.title} ${candidate.description} ${candidate.purpose ?? ""}`;
  const intent = tokenOverlap(utterance, hay);
  const typeMatch = wanted.length === 0 || wanted.includes(candidate.resourceType as UnifiedResourceType) ? 1 : 0.15;
  const published = candidate.status === "published" ? 1 : 0;
  const visOk = candidate.visibility === "public" || candidate.visibility === "unlisted" ? 1 : 0;
  const verified =
    candidate.verificationStatus === "pass" ||
    candidate.verificationStatus === "verified" ||
    candidate.verificationStatus === "trusted"
      ? 1
      : candidate.verificationStatus
        ? 0.4
        : 0.5;
  const runtime = candidate.resourceType === "action" || candidate.resourceType === "tool" ? 0.8 : 1;
  const ageMs = Date.now() - Date.parse(candidate.updatedAt || "") || 0;
  const freshness = ageMs < 1000 * 60 * 60 * 24 * 30 ? 1 : 0.5;
  const executable =
    published === 1 &&
    visOk === 1 &&
    candidate.resourceType !== "agent" &&
    (candidate.resourceType !== "action" || verified >= 0.8);

  const score =
    weights.intent * intent +
    weights.domain * (wanted.length ? typeMatch : 0.5) +
    weights.type * typeMatch +
    weights.quality * published * visOk +
    weights.verification * verified +
    weights.runtime * (executable ? runtime : 0) +
    weights.freshness * freshness;

  const reasons: string[] = [];
  if (intent > 0.2) reasons.push(`intent=${intent.toFixed(2)}`);
  if (typeMatch === 1 && wanted.length) reasons.push("type");
  if (!executable) reasons.push("not_executable");
  if (published !== 1) reasons.push("not_published");

  const type = (["action", "tool", "agent", "product", "service", "data", "knowledge"].includes(
    candidate.resourceType,
  )
    ? candidate.resourceType
    : "knowledge") as UnifiedResourceType;

  return {
    ...candidate,
    score,
    consumeMode: consumeModeForType(type),
    executable,
    reasons,
  };
}
