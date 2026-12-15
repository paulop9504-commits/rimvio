/**
 * P0-3 Need Matching Gate — Discovery score alone is not enough to execute.
 */
import type { DiscoveryHit, IntentPlan } from "@/lib/action-platform/discovery";
import type { ActionManifest } from "@/lib/action-platform/types";
import { resolveHostPlatform, type HostOsPlatform } from "@/lib/action-platform/os-local";

export function utteranceMentionsPaintApp(utterance: string): boolean {
  return /그림판|microsoft\s*paint|\bmspaint\b|\bpaint\b/i.test(utterance);
}

/** Explicit OS target in NL — null when unspecified. */
export function requestedPlatformFromUtterance(utterance: string): HostOsPlatform | null {
  if (/mac\s*os|\bmacos\b|\bmac\b|맥\s*에서|맥에서|맥북|애플\s*실리콘|darwin/i.test(utterance)) {
    return "macos";
  }
  if (/windows|윈도우|윈도\s*에서|\bwin32\b|\bwin\b/i.test(utterance)) return "windows";
  return null;
}

export function platformRequestUnsupported(
  utterance: string,
  host: HostOsPlatform = resolveHostPlatform(),
): { unsupported: true; requested: HostOsPlatform; host: HostOsPlatform; message: string } | null {
  const requested = requestedPlatformFromUtterance(utterance);
  if (!requested || requested === host) return null;
  return {
    unsupported: true,
    requested,
    host,
    message: `요청 OS(${requested})와 현재 호스트(${host})가 다릅니다. 지원하지 않는 Runtime으로 실행하지 않았습니다.`,
  };
}

function tagsOf(action: ActionManifest): string[] {
  return Array.isArray(action.tags) ? action.tags.map((t) => t.toLowerCase()) : [];
}

/** Whether Action capability actually satisfies Intent Needs (not weak token overlap). */
export function actionSatisfiesIntentNeeds(
  intent: IntentPlan,
  utterance: string,
  action: ActionManifest,
): boolean {
  const tags = tagsOf(action);
  const intentHay = `${action.intent} ${action.category} ${action.description}`.toLowerCase();

  // Creative draw without Paint app — no published illustration Action yet → miss
  if (
    (intent.needs.includes("illustration") || intent.needs.includes("creative_drawing")) &&
    !intent.needs.includes("desktop_drawing")
  ) {
    return tags.includes("illustration") || tags.includes("creative");
  }

  if (intent.needs.includes("macos_local")) {
    return (
      tags.includes("macos") ||
      action.runtimeRequirements.adapter === "macos-local" ||
      /macos.?local/.test(intentHay)
    );
  }

  if (intent.needs.includes("desktop_drawing")) {
    if (!utteranceMentionsPaintApp(utterance)) return false;
    const paintCap =
      tags.includes("paint") ||
      tags.includes("drawing") ||
      /paint|drawing|mspaint/.test(intentHay);
    if (!paintCap) return false;
  }

  if (tags.includes("paint") || tags.includes("mspaint") || /paint|mspaint/.test(intentHay)) {
    if (!utteranceMentionsPaintApp(utterance)) return false;
  }

  if (
    action.id === "research.sector-brief" ||
    tags.includes("sector") ||
    action.intent.includes("sector")
  ) {
    if (!/반도체|섹터|뉴스|브리프|sector|semiconductor/i.test(utterance)) return false;
  }

  if (
    action.id === "commerce.price-compare" ||
    tags.includes("commerce") ||
    action.intent.includes("price")
  ) {
    if (!/가격|최저가|판매처|비교|쿠팡|price/i.test(utterance)) return false;
  }

  // "로켓 보고서" must not bind Paint; "엑셀 분석" alone must not bind random office Actions
  if (/로켓|rocket/i.test(utterance) && /보고서|report/i.test(utterance) && !utteranceMentionsPaintApp(utterance)) {
    if (tags.includes("paint") || tags.includes("drawing")) return false;
  }
  if (
    /엑셀|xlsx|excel/i.test(utterance) &&
    /분석|analy/i.test(utterance) &&
    !/(주가|시세|가격|반도체|섹터|브리프|보고서\s*만들|판매처|csv)/i.test(utterance)
  ) {
    // Bare "analyze excel" — only file/analysis utilities, not stock/commerce/sector
    if (
      tags.includes("stock") ||
      tags.includes("commerce") ||
      tags.includes("sector") ||
      action.intent.includes("stock") ||
      action.intent.includes("price") ||
      action.intent.includes("sector")
    ) {
      return false;
    }
  }

  // CSV merge workflow — do not bind sector/commerce/paint
  if (intent.needs.includes("csv_merge") || (/\bcsv\b/i.test(utterance) && /(합치|병합|merge)/i.test(utterance))) {
    if (
      tags.includes("paint") ||
      tags.includes("shutdown") ||
      tags.includes("stock") ||
      tags.includes("commerce") ||
      tags.includes("sector")
    ) {
      return false;
    }
    const csvCap =
      tags.includes("csv") ||
      tags.includes("merge") ||
      action.intent.includes("csv_merge") ||
      action.id.includes("csv-merge");
    if (!csvCap) return false;
  }

  if (intent.needs.includes("system_shutdown") || tags.includes("shutdown")) {
    if (!intent.needs.includes("system_shutdown") && !tags.includes("shutdown")) return false;
  }

  if (intent.needs.includes("software_acquire")) {
    const swCap =
      tags.includes("software") ||
      tags.includes("install") ||
      tags.includes("winget") ||
      action.intent.includes("software_acquire") ||
      action.id.includes("software.discover");
    if (!swCap) return false;
    // Software install must not bind paint/csv/sector accidentally
    if (tags.includes("paint") || tags.includes("csv") || tags.includes("sector")) return false;
  }

  if (intent.needs.includes("pdf_merge") || intent.needs.includes("capability_resolve")) {
    const cap =
      tags.includes("pdf") ||
      tags.includes("capability") ||
      tags.includes("acquisition") ||
      action.intent.includes("pdf_merge") ||
      action.intent.includes("capability_resolve") ||
      action.id.includes("pdf-merge") ||
      action.id === "capability.resolve";
    if (!cap) return false;
    if (tags.includes("paint") || tags.includes("shutdown") || tags.includes("stock")) return false;
  }

  if (intent.needs.length === 1 && intent.needs[0] === "general") {
    // Vague request — never auto-bind specialized desktop/office Actions
    if (tags.includes("paint") || tags.includes("shutdown") || tags.includes("desktop")) return false;
    return false; // force capability miss for pure general
  }

  return true;
}

/**
 * Keep hits that have a real capability reason AND satisfy Need gate.
 * Score-only / synonym-only hits are dropped.
 */
export function filterHitsByNeedGate(utterance: string, intent: IntentPlan, hits: DiscoveryHit[]): DiscoveryHit[] {
  return hits.filter((hit) => {
    if (!actionSatisfiesIntentNeeds(intent, utterance, hit.action)) return false;
    const strong = hit.reasons.some(
      (r) =>
        r.startsWith("need:") ||
        r.startsWith("capability:") ||
        r.startsWith("schema:") ||
        r.startsWith("role:"),
    );
    // Allow high-confidence tag overlap for explicit paint/shutdown
    if (!strong) {
      if (utteranceMentionsPaintApp(utterance) && hit.reasons.some((r) => r.includes("paint") || r.includes("desktop"))) {
        return hit.score >= 8;
      }
      return hit.score >= 12 && hit.reasons.some((r) => r.startsWith("tag:") || r.startsWith("token:"));
    }
    return hit.score > 0;
  });
}
