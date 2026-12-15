import { inferActionRole, preferredRolesForUtterance } from "@/lib/action-platform/action-role";
import { isSpecificPlanPhrase } from "@/lib/action-platform/drawing-plan";
import {
  buildDiscoveryDocument,
  cosineSimilarity,
  embedBag,
  needsToQueryTags,
  tagOverlapScore,
  tokenizeForDiscovery,
} from "@/lib/action-platform/discovery-embed";
import { scoreSchemaAgainstIntent } from "@/lib/action-platform/discovery-schema";
import { listExecutableActions, listInactiveActions } from "@/lib/action-platform/registry";
import type { ActionDeployment } from "@/lib/action-platform/registry";
import type { ActionManifest, ActionRole } from "@/lib/action-platform/types";

export type DiscoveryHit = {
  action: ActionManifest;
  score: number;
  reasons: string[];
  deployment?: ActionDeployment;
  /** Local bag-hash cosine (0..1). Not a hosted embedding API. */
  embeddingSimilarity?: number;
};

/**
 * Structured Hub intent — expresses capability Needs, never Action ids.
 * Discovery binds Needs → Hub resourceId@version.
 */
export type IntentPlan = {
  goal: string;
  tasks: string[];
  /** Capability nouns (market_data, desktop_drawing, …) — not Manifest ids. */
  needs: string[];
  /** Expected artifact kinds (xlsx, image, table, …). */
  outputs: string[];
  /** Soft constraints (color, application class, location) — never Action ids. */
  constraints: Record<string, string>;
  successCriteria: string[];
  preferredRoles: ActionRole[];
};

/** True when a string looks like a Hub Action / resource id (must not appear in Intent needs). */
export function looksLikeInventedActionId(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/^[a-z][a-z0-9_]*\.[a-z0-9_.-]+$/i.test(v)) return true;
  if (/^(act_|ur_|res_|action\.)/i.test(v)) return true;
  return false;
}

/** Turn NL into coarse tasks + capability needs (deterministic MVP). */
export function parseIntent(utterance: string): IntentPlan {
  const goal = utterance.trim().slice(0, 240);
  const tasks: string[] = [];
  const needs: string[] = [];
  const outputs: string[] = [];
  const constraints: Record<string, string> = {};
  const successCriteria: string[] = [];
  const text = utterance.toLowerCase();

  if (/주가|주식|시세|semiconductor|반도체|종목/.test(utterance) || /stock|market/.test(text)) {
    tasks.push("시장·주가 데이터 확보");
    needs.push("market_data", "research");
    outputs.push("quotes_or_table");
    successCriteria.push("market_or_quote_data_obtained");
  }
  if (/재무|재무제표|financial/.test(utterance)) {
    tasks.push("재무 데이터 확보");
    needs.push("financial");
    outputs.push("financial_metrics");
    successCriteria.push("verified_financial_facts_or_action_output");
  }
  if (/뉴스|동향|조사|research|뉴스/.test(utterance)) {
    tasks.push("뉴스·이슈 조사");
    needs.push("research", "news");
    outputs.push("brief");
    successCriteria.push("research_brief_produced");
  }
  if (/가격|최저가|판매처|쿠팡|상품/.test(utterance)) {
    tasks.push("가격·판매처 비교");
    needs.push("commerce", "price");
    outputs.push("price_table");
    successCriteria.push("price_comparison_artifact");
  }
  // Phase 2.3 — CSV folder merge → Excel (before bare xlsx so needs include csv_merge)
  if (
    /\bcsv\b|씨에스브이/i.test(utterance) &&
    /(합치|병합|merge|통합|모아|폴더)/i.test(utterance) &&
    /(엑셀|excel|xlsx|보고서|리포트)/i.test(utterance)
  ) {
    tasks.push("CSV 병합 후 Excel 보고서 생성");
    needs.push("csv_merge", "xlsx", "office", "file");
    outputs.push("xlsx");
    successCriteria.push("csv_merged_xlsx_verified");
  } else if (/엑셀|excel|xlsx|보고서|리포트/.test(utterance)) {
    tasks.push("표·보고서 산출물 생성");
    needs.push("xlsx", "office");
    outputs.push("xlsx");
    successCriteria.push("xlsx_or_table_artifact_verified");
  }
  if (/글자\s*수|단어\s*수|문장\s*수|텍스트.{0,8}분석|text\s*stats/i.test(utterance)) {
    tasks.push("텍스트 통계 분석");
    needs.push("analysis", "text_stats");
    outputs.push("stats");
    successCriteria.push("text_stats_returned");
  } else if (/분석/.test(utterance)) {
    tasks.push("데이터 분석·정리");
    needs.push("analysis");
    outputs.push("analysis");
    successCriteria.push("analysis_output_verified");
  }
  if (/코드\s*실행|샌드박스|javascript|js\s*코드|계산식/i.test(utterance)) {
    tasks.push("샌드박스 코드 실행");
    needs.push("code_sandbox", "compute");
    outputs.push("analysis");
    successCriteria.push("sandbox_result_accepted");
  }
  // Desktop drawing Need — only when Paint/mspaint is explicitly named (P0-3).
  // "화성에 로켓 그려줘" must NOT invent desktop_drawing → windows paint success.
  if (/그림판|microsoft\s*paint|\bmspaint\b|\bpaint\b/i.test(utterance)) {
    tasks.push("데스크톱 드로잉 능력으로 이미지 생성");
    needs.push("desktop_drawing", "interact");
    outputs.push("image");
    constraints.application_class = "desktop_paint_or_equivalent";
    if (/빨간|빨강|red/i.test(utterance)) constraints.color = "red";
    if (/로켓|rocket/i.test(utterance)) constraints.subject = "rocket";
    if (/바탕\s*화면|desktop/i.test(utterance)) constraints.save_location = "desktop";
    successCriteria.push("desktop_drawing_capability_bound", "image_artifact_verified");
  } else if (/로켓|rocket/i.test(utterance) && /그려|draw|그림/i.test(utterance)) {
    // Creative draw without Paint app → capability miss path (no windows-local paint bind)
    tasks.push("일러스트/드로잉 능력 찾기");
    needs.push("illustration", "creative_drawing");
    outputs.push("image");
    successCriteria.push("illustration_capability_bound");
  }
  if (isShutdownUtterance(utterance)) {
    tasks.push("Windows 시스템 종료");
    needs.push("system_shutdown", "shutdown", "system");
    outputs.push("shutdown_ack");
    constraints.destructive = "true";
    successCriteria.push("shutdown_accepted_or_dry_run");
  }
  if (/macos\s*local|macos-local|mac\s*local\s*runtime|맥\s*로컬\s*런타임/i.test(utterance)) {
    tasks.push("macOS Local Runtime 프로브");
    needs.push("macos_local", "desktop");
    outputs.push("runtime_status");
    successCriteria.push("macos_local_probe_bound");
  }
  // Phase 2.5 — PDF merge / capability acquisition
  if (/\bpdf\b|피디에프/i.test(utterance) && /(합치|병합|merge|합쳐)/i.test(utterance)) {
    tasks.push("PDF 병합 Capability 확보·실행");
    needs.push("pdf_merge", "document", "capability_resolve");
    outputs.push("pdf");
    successCriteria.push("pdf_merged_or_capability_resolved");
  }
  // Phase 2.4 — software discovery / safe install (curated catalog; not arbitrary web install)
  if (
    /(프로그램|소프트웨어|software).{0,16}(설치|install|다운로드)/i.test(utterance) ||
    /(설치|install).{0,16}(프로그램|소프트웨어|software)/i.test(utterance) ||
    /(없어서|없는데).{0,32}(설치|찾아서\s*설치)/i.test(utterance) ||
    /무료\s*프로그램\s*찾아서\s*설치/i.test(utterance) ||
    /(영상|이미지|pdf|압축|3d).{0,12}(편집\s*)?프로그램.{0,12}(설치|없)/i.test(utterance)
  ) {
    tasks.push("필요 소프트웨어 탐색·안전 설치");
    needs.push("software_acquire", "install");
    if (/영상|비디오|video/i.test(utterance)) needs.push("video_edit");
    if (/이미지|사진|image|photo/i.test(utterance)) needs.push("image_edit");
    if (/\bpdf\b/i.test(utterance)) needs.push("pdf");
    if (/압축|zip|archive/i.test(utterance)) needs.push("archive");
    outputs.push("software_install_ack");
    successCriteria.push("software_candidate_or_install_verified");
  }
  if (tasks.length === 0) {
    tasks.push("요청에 맞는 Hub 능력 찾기");
    needs.push("general");
    // Do not push generic "artifact" — it false-matches every Action with fileName/accepted.
    successCriteria.push("hub_action_bound_and_verified");
  }

  const preferredRoles = preferredRolesForUtterance(utterance);
  const plan: IntentPlan = {
    goal,
    tasks,
    needs: [...new Set(needs)],
    outputs: [...new Set(outputs)],
    constraints,
    successCriteria: [...new Set(successCriteria)],
    preferredRoles,
  };

  for (const need of plan.needs) {
    if (looksLikeInventedActionId(need)) {
      throw new Error(`IntentPlan must not invent Action ids (needs=${need})`);
    }
  }
  return plan;
}

/** Explicit PC power-off requests only — Agent must not invent shutdown. */
export function isShutdownUtterance(utterance: string): boolean {
  const text = utterance.trim();
  if (!text) return false;
  return (
    /(컴퓨터|pc|피씨|시스템|윈도우|전원).{0,16}(꺼|종료)/i.test(text) ||
    /(꺼|종료).{0,8}(컴퓨터|pc|피씨|시스템|윈도우|전원)/i.test(text) ||
    /shutdown|power\s*off|turn\s*off\s*(the\s*)?(pc|computer|system)/i.test(text)
  );
}

function actionTags(action: ActionManifest): string[] {
  return Array.isArray(action.tags) ? action.tags : [];
}

function rankCatalog(
  utterance: string,
  catalog: ActionManifest[],
  limit: number,
  deployment?: ActionDeployment,
): DiscoveryHit[] {
  const intent = parseIntent(utterance);
  const preferredRoles = preferredRolesForUtterance(utterance);
  const tokens = tokenizeForDiscovery(utterance);
  const queryTags = [
    ...needsToQueryTags(intent.needs),
    ...tokens.filter((token) => token.length >= 3).slice(0, 12),
  ];
  const queryVector = embedBag(utterance);
  const hits: DiscoveryHit[] = [];

  for (const action of catalog) {
    const reasons: string[] = [];
    let score = 0;
    const tags = actionTags(action);
    const role = inferActionRole(action);
    if (preferredRoles.includes(role)) {
      score += 4;
      reasons.push(`role:${role}`);
    }
    const doc = buildDiscoveryDocument({
      id: action.id,
      version: action.version,
      name: action.name,
      intent: action.intent,
      description: action.description,
      category: action.category,
      tags,
      effects: action.effects,
      preconditions: action.preconditions,
      synonyms: action.metadata.discoverySynonyms,
    });
    const hay = doc.text.toLowerCase();
    for (const phrase of action.metadata.discoverySynonyms ?? []) {
      if (!isSpecificPlanPhrase(phrase)) continue;
      if (utterance.toLowerCase().includes(phrase.trim().toLowerCase())) {
        score += 25;
        reasons.push(`synonym:${phrase.trim()}`);
        break;
      }
    }

    // --- tags (primary Hub routing signal) ---
    const overlap = tagOverlapScore(
      queryTags.map((t) => t.toLowerCase()),
      tags,
    );
    if (overlap.score > 0) {
      score += overlap.score;
      for (const tag of overlap.matched.slice(0, 4)) reasons.push(`tag:${tag}`);
    }
    for (const token of tokens) {
      if (tags.includes(token)) {
        score += 3;
        if (reasons.length < 8) reasons.push(`tag-token:${token}`);
      }
    }

    // --- needs vs haystack (category / intent / description) ---
    for (const need of intent.needs) {
      if (hay.includes(need) || action.category.includes(need) || action.intent.includes(need)) {
        score += 3;
        reasons.push(`need:${need}`);
      }
      // desktop_drawing ↔ paint/drawing tags (Need noun, not Action id)
      if (
        need === "desktop_drawing" &&
        (tags.includes("paint") ||
          tags.includes("drawing") ||
          tags.includes("desktop") ||
          action.intent.includes("desktop") ||
          action.intent.includes("drawing"))
      ) {
        score += 10;
        reasons.push("need:desktop_drawing");
      }
    }

    // --- Phase 2 schema ranking (outputs / constraints vs Manifest I/O) ---
    const schemaFit = scoreSchemaAgainstIntent(intent, action);
    if (schemaFit.score > 0) {
      score += schemaFit.score;
      for (const reason of schemaFit.reasons.slice(0, 6)) reasons.push(reason);
    }

    // --- token overlap on discovery document ---
    for (const token of tokens) {
      if (hay.includes(token)) {
        score += 1;
        if (reasons.length < 10) reasons.push(`token:${token}`);
      }
    }

    // Capability signals via tags (prefer tags over Action-id hardcoding)
    if (
      /가격|최저가|판매처|쿠팡/.test(utterance) &&
      (tags.includes("price") || tags.includes("commerce") || action.intent.includes("price"))
    ) {
      score += 8;
      reasons.push("capability:price_compare");
    }
    if (
      /반도체|뉴스|섹터|브리프/.test(utterance) &&
      (tags.includes("sector") || tags.includes("news") || action.intent.includes("sector"))
    ) {
      score += 8;
      reasons.push("capability:sector_brief");
    }
    if (
      /(최신|현재).{0,8}(주가|시세)|상장\s*기업|종목/.test(utterance) &&
      (tags.includes("live") || tags.includes("quotes") || tags.includes("stock")) &&
      action.runtimeRequirements.adapter === "api" &&
      action.metadata.dataMode === "live"
    ) {
      score += 12;
      reasons.push("capability:live_quotes");
    }
    if (/엑셀|xlsx|보고서/.test(utterance) && (tags.includes("xlsx") || tags.includes("excel"))) {
      score += 3;
      reasons.push("capability:xlsx");
    }
    if (
      intent.needs.includes("csv_merge") &&
      (tags.includes("csv") ||
        tags.includes("merge") ||
        action.intent.includes("csv_merge") ||
        action.id.includes("csv-merge"))
    ) {
      score += 14;
      reasons.push("need:csv_merge");
    }
    if (
      /\bcsv\b/i.test(utterance) &&
      /(합치|병합|merge|통합)/i.test(utterance) &&
      (tags.includes("csv") || tags.includes("merge"))
    ) {
      score += 10;
      reasons.push("capability:csv_merge");
    }
    if (
      intent.needs.includes("software_acquire") &&
      (tags.includes("software") ||
        tags.includes("install") ||
        tags.includes("winget") ||
        action.intent.includes("software_acquire"))
    ) {
      score += 16;
      reasons.push("need:software_acquire");
    }
    if (
      intent.needs.includes("pdf_merge") &&
      (tags.includes("pdf") ||
        tags.includes("capability") ||
        action.intent.includes("pdf_merge") ||
        action.intent.includes("capability_resolve") ||
        action.id.includes("pdf-merge") ||
        action.id === "capability.resolve")
    ) {
      score += 15;
      reasons.push("need:pdf_merge");
    }
    if (
      intent.needs.includes("capability_resolve") &&
      (tags.includes("capability") || action.intent.includes("capability_resolve"))
    ) {
      score += 10;
      reasons.push("need:capability_resolve");
    }
    if (
      /글자\s*수|단어\s*수|문장\s*수|텍스트/.test(utterance) &&
      (tags.includes("text") || tags.includes("stats") || tags.includes("analysis"))
    ) {
      score += 10;
      reasons.push("capability:text_stats");
    }
    if (isShutdownUtterance(utterance) && (tags.includes("shutdown") || action.intent.includes("shutdown"))) {
      score += 20;
      reasons.push("capability:system_shutdown");
    }
    // Shutdown-class Actions do not attach to unrelated requests
    if (!isShutdownUtterance(utterance) && (tags.includes("shutdown") || action.intent.includes("shutdown"))) {
      continue;
    }
    // Desktop drawing Need — only paint/drawing/desktop Actions; never random office Actions
    if (intent.needs.includes("desktop_drawing")) {
      const desktopHit =
        tags.includes("paint") ||
        tags.includes("drawing") ||
        tags.includes("desktop") ||
        action.intent.includes("desktop_drawing") ||
        action.intent.includes("desktop");
      if (!desktopHit) continue;
    }
    if (intent.needs.includes("macos_local")) {
      const macHit =
        tags.includes("macos") ||
        action.runtimeRequirements.adapter === "macos-local" ||
        action.intent.includes("macos_local");
      if (!macHit) continue;
      score += 12;
      reasons.push("need:macos_local");
    }
    if (intent.needs.includes("code_sandbox")) {
      const codeHit =
        tags.includes("sandbox") ||
        tags.includes("code") ||
        action.intent.includes("code_sandbox");
      if (!codeHit) continue;
      score += 8;
      reasons.push("need:code_sandbox");
    }

    // bag-hash embedding re-ranks only — never invents a hit alone (false positives otherwise)
    const sim = cosineSimilarity(queryVector, doc.vector);
    if (score > 0 && sim >= 0.12) {
      score += Math.round(sim * 20);
      reasons.push(`embed:${sim.toFixed(2)}`);
    }

    if (score > 0) {
      hits.push({
        action,
        score,
        reasons: [...new Set(reasons)],
        deployment,
        embeddingSimilarity: Number(sim.toFixed(4)),
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score || a.action.id.localeCompare(b.action.id)).slice(0, limit);
}

/** Hub Action Discovery — published Registry entries only. Never Studio files. */
export async function discoverHubActions(utterance: string, limit = 8): Promise<DiscoveryHit[]> {
  const { actionSupportsHostPlatform } = await import("@/lib/action-platform/os-local/platforms");
  const { filterHitsByNeedGate } = await import("@/lib/action-platform/need-gate");
  const catalog = (await listExecutableActions()).filter((action) => actionSupportsHostPlatform(action));
  const ranked = rankCatalog(utterance, catalog, Math.max(limit * 2, 12), "published");
  const intent = parseIntent(utterance);
  return filterHitsByNeedGate(utterance, intent, ranked).slice(0, limit);
}

/** Inactive Hub entries (disabled / deleted) — explanation only, never executable. */
export async function discoverInactiveActions(utterance: string, limit = 4): Promise<DiscoveryHit[]> {
  const inactive = await listInactiveActions();
  const hits: DiscoveryHit[] = [];
  for (const row of inactive) {
    const ranked = rankCatalog(utterance, [row.action], 1, row.deployment);
    if (ranked[0]) hits.push(ranked[0]);
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
