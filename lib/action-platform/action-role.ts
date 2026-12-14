import type { ActionManifest, ActionRole } from "@/lib/action-platform/types";

export const ACTION_ROLES: ActionRole[] = [
  "data_access",
  "transform",
  "compute",
  "create",
  "interact",
  "verify",
  "recover",
];

/** Infer role when Manifest omits it — never invent a new Action type. */
export function inferActionRole(manifest: Pick<ActionManifest, "category" | "tags" | "intent" | "role">): ActionRole {
  if (manifest.role && ACTION_ROLES.includes(manifest.role)) return manifest.role;
  const bag = `${manifest.category} ${manifest.intent} ${manifest.tags.join(" ")}`.toLowerCase();
  if (/verify|validat|check|검수|검증/.test(bag)) return "verify";
  if (/recover|retry|fallback|복구/.test(bag)) return "recover";
  if (/shutdown|paint|desktop|browser|interact|click|draw|조작/.test(bag)) return "interact";
  if (/fetch|quote|price|data|ingest|조회|시세/.test(bag)) return "data_access";
  if (/transform|convert|csv|json|map|변환/.test(bag)) return "transform";
  if (/compute|indicat|margin|calc|분석|계산/.test(bag)) return "compute";
  return "create";
}

/** Preferred roles from a coarse Hub intent utterance. */
export function preferredRolesForUtterance(utterance: string): ActionRole[] {
  const text = utterance.toLowerCase();
  const out: ActionRole[] = [];
  if (/검증|확인|verify|검수/.test(text)) out.push("verify");
  if (/복구|다시|retry|recover/.test(text)) out.push("recover");
  if (/그려|그림판|클릭|실행해|열어서|desktop|paint/.test(text)) out.push("interact");
  if (/조회|가져|시세|주가|주식|데이터|fetch|quote|stock/.test(text)) out.push("data_access");
  if (/변환|csv|json|transform/.test(text)) out.push("transform");
  if (/계산|분석|이동평균|수익률|compute/.test(text)) out.push("compute");
  if (/엑셀|보고서|만들|생성|xlsx|create/.test(text)) out.push("create");
  // No default boost — empty means Discovery ranks by tags/intent only (avoids false hits).
  return [...new Set(out)];
}
