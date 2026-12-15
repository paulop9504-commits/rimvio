/**
 * Capability Gap Detection — before inventing Actions or claiming success.
 */
import { parseIntent, type DiscoveryHit } from "@/lib/action-platform/discovery";
import { detectSoftwareCategory } from "@/lib/action-platform/software/discover";
import type { CapabilityGapReport, CapabilityGapStatus } from "@/lib/action-platform/capability-acquisition/types";

export function detectCapabilityCategory(utterance: string): string | null {
  if (/\bpdf\b/i.test(utterance) && /(합치|병합|merge|합쳐)/i.test(utterance)) return "pdf_merge";
  if (/\bcsv\b/i.test(utterance) && /(합치|병합|merge)/i.test(utterance)) return "csv_merge";
  if (/그림판|mspaint|\bpaint\b/i.test(utterance)) return "desktop_paint";
  const sw = detectSoftwareCategory(utterance);
  if (sw !== "unknown") return sw;
  return null;
}

/**
 * Classify gap given Discovery hits (already Need-gated preferred).
 */
export function detectCapabilityGap(
  utterance: string,
  hits: DiscoveryHit[],
): CapabilityGapReport {
  const intent = parseIntent(utterance);
  const category = detectCapabilityCategory(utterance);
  const reasons: string[] = [];
  const matchedActionIds = hits.map((h) => h.action.id);

  const strong = hits.filter((h) =>
    h.reasons.some(
      (r) =>
        r.startsWith("need:") ||
        r.startsWith("capability:") ||
        r.startsWith("schema:") ||
        r.startsWith("role:"),
    ),
  );

  if (strong.length >= 1) {
    const hasVerify = strong.every(
      (h) =>
        (h.action.verification?.rules?.length ?? 0) > 0 &&
        (h.action.evidence?.required?.length ?? 0) > 0,
    );
    if (!hasVerify) {
      reasons.push("matched Action missing verification/evidence requirements");
      return {
        utterance,
        status: "verification_missing",
        needs: intent.needs,
        category,
        matchedActionIds,
        message: "매칭 Action에 Verification이 부족해 실행하지 않습니다.",
        reasons,
      };
    }
    const needsConfirm = strong.some((h) =>
      h.action.permissions.some((p) => p.requiresConfirmation || p.destructive),
    );
    if (needsConfirm && !/확인|승인|confirm/i.test(utterance)) {
      // Not always permission_required — destructive is handled elsewhere; soft note
      reasons.push("permission may be required at execute time");
    }
    if (strong.length >= 2) {
      reasons.push("multiple Hub Actions — composition candidate");
      return {
        utterance,
        status: "composable",
        needs: intent.needs,
        category,
        matchedActionIds: strong.map((h) => h.action.id),
        message: "기존 Hub Action 조합으로 수행 가능할 수 있습니다.",
        reasons,
      };
    }
    reasons.push(`available via ${strong[0]!.action.id}`);
    return {
      utterance,
      status: "available",
      needs: intent.needs,
      category,
      matchedActionIds: [strong[0]!.action.id],
      message: `기존 Hub Action 사용 가능: ${strong[0]!.action.name}`,
      reasons,
    };
  }

  // Software-shaped request without install Action bound
  if (
    /(프로그램|소프트웨어).{0,16}(설치|없)/i.test(utterance) ||
    /무료\s*프로그램\s*찾아서\s*설치/i.test(utterance)
  ) {
    reasons.push("software acquisition path (Phase 2.4)");
    return {
      utterance,
      status: "software_missing",
      needs: intent.needs,
      category: category ?? detectSoftwareCategory(utterance),
      matchedActionIds,
      message: "필요 소프트웨어가 없거나 설치 Action 바인딩이 필요합니다.",
      reasons,
    };
  }

  // Known category with no Action
  if (category === "pdf_merge" || category === "csv_merge") {
    reasons.push(`category=${category} has no bound Action`);
    return {
      utterance,
      status: "action_missing",
      needs: intent.needs,
      category,
      matchedActionIds,
      message: `필요 Capability(${category})에 대한 Hub Action이 없습니다. Action Acquisition을 시도할 수 있습니다.`,
      reasons,
    };
  }

  if (intent.needs.includes("illustration") || intent.needs.includes("creative_drawing")) {
    reasons.push("illustration capability unsupported in current Hub");
    return {
      utterance,
      status: "unsupported",
      needs: intent.needs,
      category,
      matchedActionIds,
      message: "지원하지 않는 Capability입니다 (예: Paint 없는 일러스트).",
      reasons,
    };
  }

  if (hits.length === 0) {
    reasons.push("Hub Discovery empty");
    return {
      utterance,
      status: "action_missing",
      needs: intent.needs,
      category,
      matchedActionIds: [],
      message: "실행 가능한 Hub Action이 없습니다.",
      reasons,
    };
  }

  reasons.push("hits present but Need gate / weak match only");
  return {
    utterance,
    status: "action_missing",
    needs: intent.needs,
    category,
    matchedActionIds,
    message: "요청에 맞는 Trusted Action을 확정하지 못했습니다.",
    reasons,
  };
}

export function gapStatusLabel(status: CapabilityGapStatus): string {
  switch (status) {
    case "available":
      return "기존 기능 사용 가능";
    case "composable":
      return "기존 Action 조합 가능";
    case "software_missing":
      return "소프트웨어 탐색 필요";
    case "action_missing":
      return "Action 생성/보완 필요";
    case "runtime_missing":
      return "Runtime Adapter 부족";
    case "verification_missing":
      return "검증 기능 부족 — 실행 차단";
    case "permission_required":
      return "권한 승인 필요";
    case "unsupported":
      return "지원하지 않음";
  }
}
