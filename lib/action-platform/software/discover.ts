/**
 * Software Discovery — curated catalog first.
 * Web search URLs are never auto-confirmed as download/install targets.
 */
import { CURATED_SOFTWARE_CATALOG } from "@/lib/action-platform/software/catalog";
import type { SoftwareCandidate, SoftwareManifest } from "@/lib/action-platform/software/types";
import { listSoftwareRegistry } from "@/lib/action-platform/software/registry";

export type SoftwareNeedCategory =
  | "video_edit"
  | "image_edit"
  | "pdf"
  | "archive"
  | "3d_model"
  | "office"
  | "unknown";

export function detectSoftwareCategory(utterance: string): SoftwareNeedCategory {
  const t = utterance.toLowerCase();
  if (/영상\s*편집|비디오\s*편집|video\s*edit|movie\s*edit|영상\s*만들/i.test(utterance) || /video.?edit/.test(t)) {
    return "video_edit";
  }
  if (/이미지\s*편집|사진\s*편집|포토샵|image\s*edit|photo\s*edit|gimp/i.test(utterance)) {
    return "image_edit";
  }
  if (/\bpdf\b|피디에프/i.test(utterance)) return "pdf";
  if (/압축|zip|7-?zip|unzip|archive|rar/i.test(utterance)) return "archive";
  if (/3d|쓰리디|모델링|blender|blend/i.test(utterance)) return "3d_model";
  if (/오피스|워드|파워포인트|스프레드시트|libreoffice|\.docx\b|\.pptx\b|\.xlsx\b/i.test(utterance) && !/csv/i.test(utterance)) {
    return "office";
  }
  if (/\.mp4\b|\.mov\b|동영상/i.test(utterance)) return "video_edit";
  return "unknown";
}

export function utteranceRequestsSoftwareInstall(utterance: string): boolean {
  return (
    /(설치|install|다운로드|download)/i.test(utterance) &&
    /(프로그램|소프트웨어|software|앱|application|툴|tool)/i.test(utterance)
  ) ||
    /(없어서|없는|없네).{0,24}(설치|찾아서|찾아)/i.test(utterance) ||
    /(무료\s*프로그램|프로그램\s*찾아서\s*설치)/i.test(utterance);
}

function categoryTags(cat: SoftwareNeedCategory): string[] {
  switch (cat) {
    case "video_edit":
      return ["video_edit", "video", "media_edit"];
    case "image_edit":
      return ["image_edit", "image", "photo"];
    case "pdf":
      return ["pdf", "pdf_read", "document"];
    case "archive":
      return ["archive", "zip", "compress"];
    case "3d_model":
      return ["3d", "3d_model", "modeling"];
    case "office":
      return ["office", "document", "spreadsheet"];
    default:
      return [];
  }
}

function scoreManifest(
  utterance: string,
  category: SoftwareNeedCategory,
  sw: SoftwareManifest,
): SoftwareCandidate | null {
  const reasons: string[] = [];
  let score = 0;
  const tags = categoryTags(category);
  for (const tag of tags) {
    if (sw.capabilityTags.includes(tag)) {
      score += 8;
      reasons.push(`capability:${tag}`);
    }
  }
  const hay = `${sw.name} ${sw.description} ${sw.capabilityTags.join(" ")}`.toLowerCase();
  for (const token of utterance.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3)) {
    if (hay.includes(token)) {
      score += 1;
      if (reasons.length < 8) reasons.push(`token:${token}`);
    }
  }
  if (sw.free && /무료|free/i.test(utterance)) {
    score += 3;
    reasons.push("free");
  }
  if (!sw.free && /무료|free/i.test(utterance)) {
    score -= 5;
    reasons.push("paid_vs_free_request");
  }
  if (sw.trustLevel === "blocked" || sw.trustLevel === "unverified") {
    return null;
  }
  if (score <= 0 && category === "unknown") return null;
  if (score <= 0) return null;
  return { ...sw, matchScore: score, matchReasons: reasons };
}

/** Discover install candidates from curated + local Software Registry only. */
export async function discoverSoftwareCandidates(
  utterance: string,
  options?: { includeRegistry?: boolean; limit?: number },
): Promise<{
  category: SoftwareNeedCategory;
  candidates: SoftwareCandidate[];
  capabilityMiss: boolean;
  message: string;
}> {
  const category = detectSoftwareCategory(utterance);
  const pool: SoftwareManifest[] = [...CURATED_SOFTWARE_CATALOG];
  if (options?.includeRegistry !== false) {
    const registered = await listSoftwareRegistry();
    for (const sw of registered) {
      if (!pool.some((p) => p.softwareId === sw.softwareId)) pool.push(sw);
    }
  }

  const scored: SoftwareCandidate[] = [];
  for (const sw of pool) {
    const hit = scoreManifest(utterance, category, sw);
    if (hit) scored.push(hit);
  }
  scored.sort((a, b) => b.matchScore - a.matchScore);
  const limit = options?.limit ?? 5;
  const candidates = scored.slice(0, limit);

  if (candidates.length === 0) {
    return {
      category,
      candidates: [],
      capabilityMiss: true,
      message:
        category === "unknown"
          ? "소프트웨어 카테고리를 확정하지 못했습니다. Capability Miss — 임의 설치를 하지 않습니다."
          : `카테고리(${category})에 맞는 큐레이션 Software가 없습니다. 웹 검색 URL로 자동 설치하지 않습니다.`,
    };
  }

  return {
    category,
    candidates,
    capabilityMiss: false,
    message: `${candidates.length}개 후보 (curated/registry). 최고 신뢰: ${candidates[0]!.trustLevel}`,
  };
}

/** Reject non-allowlisted / non-HTTPS URLs as install sources. */
export function assertSafeDownloadUrl(
  url: string,
  allowedHosts: string[],
): { ok: true; https: true; host: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "invalid URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "HTTPS required" };
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = allowedHosts.map((h) => h.toLowerCase());
  if (!allowed.some((h) => host === h || host.endsWith(`.${h}`))) {
    return { ok: false, reason: `host not allowlisted: ${host}` };
  }
  // Block common ad/mirror patterns in path
  if (/\/(click|ad|mirror|softonic|download\.cnet)/i.test(parsed.pathname + parsed.search)) {
    return { ok: false, reason: "suspicious download path" };
  }
  return { ok: true, https: true, host };
}
