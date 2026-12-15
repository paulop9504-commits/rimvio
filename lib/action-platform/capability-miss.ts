import { preferredRolesForUtterance } from "@/lib/action-platform/action-role";
import { parseIntent } from "@/lib/action-platform/discovery";
import type { ActionRole } from "@/lib/action-platform/types";

export type CapabilityNeedHint = {
  goal: string;
  tasks: string[];
  needs: string[];
  preferredRoles: ActionRole[];
  /** What a Creator should register — not an invented Action id. */
  suggestedResource: {
    intent: string;
    domain: string;
    role: ActionRole;
    requiredOutputs: string[];
    inputHints: string[];
  };
  messageKo: string;
};

/**
 * Structured Hub gap report — Agent must not invent Action ids.
 * Used by recordCapabilityMiss + agent discover-fail path.
 */
export function buildCapabilityNeedHint(utterance: string): CapabilityNeedHint {
  const intent = parseIntent(utterance);
  const preferredRoles =
    intent.preferredRoles.length > 0 ? intent.preferredRoles : preferredRolesForUtterance(utterance);
  const role = preferredRoles[0] ?? "create";
  const requiredOutputs =
    intent.outputs.length > 0
      ? intent.outputs
      : (() => {
          const out: string[] = [];
          if (/엑셀|xlsx|보고서|리포트/i.test(utterance)) out.push("xlsx");
          if (/표|table|csv/i.test(utterance)) out.push("table");
          if (/이미지|그림|png|jpg/i.test(utterance)) out.push("image");
          if (out.length === 0) out.push("artifact");
          return out;
        })();

  const inputHints: string[] = [];
  if (/삼성|종목|주가|기업/i.test(utterance)) inputHints.push("entity_or_ticker");
  if (/기간|년|분기|10\s*년/i.test(utterance)) inputHints.push("period");
  if (/이동평균|지표|수익률/i.test(utterance)) inputHints.push("indicators");
  for (const key of Object.keys(intent.constraints)) {
    if (!inputHints.includes(key)) inputHints.push(key);
  }
  if (inputHints.length === 0) inputHints.push("query");

  const domain =
    intent.needs.find((n) =>
      [
        "commerce",
        "research",
        "financial",
        "system",
        "desktop_drawing",
        "interact",
        "csv_merge",
        "software_acquire",
      ].includes(n),
    ) ??
    intent.needs[0] ??
    "general";

  const suggestedIntent = intent.needs.includes("software_acquire")
    ? "software_acquire"
    : intent.needs.includes("desktop_drawing")
      ? "desktop_drawing"
      : intent.needs.includes("price") || intent.needs.includes("commerce")
        ? "price_compare_or_shop"
        : intent.needs.includes("system_shutdown")
          ? "system_shutdown"
          : intent.needs.includes("market_data") || intent.needs.includes("research")
            ? "market_research_report"
            : "generic_task_completion";

  const roleLine = preferredRoles.length > 0 ? preferredRoles.join("|") : role;
  const messageKo = [
    "Hub Registry에 이 요청을 수행할 실행 가능 Action이 없습니다.",
    `필요 능력 힌트: domain=${domain} role=${roleLine} outputs=${requiredOutputs.join(",")}`,
    intent.needs.includes("software_acquire")
      ? "소프트웨어 설치가 필요하면 curated Software Registry / software.discover-install Hub Action을 사용하세요 (임의 URL 자동 설치 금지)."
      : `등록 제안 intent=${suggestedIntent} (Core에 하드코딩하지 말고 Studio→Hub Publish).`,
    intent.successCriteria.length
      ? `성공 기준: ${intent.successCriteria.slice(0, 3).join(", ")}.`
      : "",
    "Runtime은 호출하지 않았습니다.",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    goal: intent.goal,
    tasks: intent.tasks,
    needs: intent.needs,
    preferredRoles,
    suggestedResource: {
      intent: suggestedIntent,
      domain,
      role,
      requiredOutputs,
      inputHints,
    },
    messageKo,
  };
}
