/** What a developer hands Studio. One utterance lands in exactly one of these. */
export const STUDIO_SUPPLY_KINDS = ["action", "data", "knowledge", "workflow", "verification"] as const;

export type StudioSupplyKind = (typeof STUDIO_SUPPLY_KINDS)[number];

export const STUDIO_SUPPLY_LABEL: Record<StudioSupplyKind, string> = {
  action: "실행",
  data: "사실",
  knowledge: "방법",
  workflow: "순서",
  verification: "검사",
};

type FieldType = "string" | "number" | "boolean";

export type ActionSupply = {
  kind: "action";
  id: string;
  version: string;
  name: string;
  input: Record<string, FieldType>;
  output: Record<string, FieldType>;
  permissions: string[];
};

export type DataSupply = {
  kind: "data";
  id: string;
  version: string;
  name: string;
  source: string;
  schema: Record<string, FieldType>;
  records: Array<Record<string, string | number>>;
};

export type KnowledgeSupply = {
  kind: "knowledge";
  id: string;
  version: string;
  name: string;
  domain: string;
  steps: string[];
};

export type WorkflowSupply = {
  kind: "workflow";
  id: string;
  version: string;
  name: string;
  steps: Array<{ actionId: string; after?: string }>;
};

export type VerificationSupply = {
  kind: "verification";
  id: string;
  version: string;
  name: string;
  targetId: string;
  rules: Array<"output_schema" | "file_exists" | "runtime_accepted" | "records_present">;
};

export type StudioSupply = ActionSupply | DataSupply | KnowledgeSupply | WorkflowSupply | VerificationSupply;

const VERSION = "0.1.0";

function supplyId(kind: StudioSupplyKind, utterance: string): string {
  let hash = 0;
  for (const char of utterance.trim()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return `${kind}.${hash.toString(16).slice(0, 6)}`;
}

function pairs(utterance: string): Array<[string, string]> {
  return utterance
    .split(/\n|·/)
    .map((line) => line.match(/^([^:]{1,40}):\s*(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => [match[1]!.trim(), match[2]!.trim()]);
}

function stepsFrom(utterance: string): string[] {
  const parts = utterance
    .split(/\s*(?:다음|그리고|→|,)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [utterance.trim()];
}

/** Most specific kind wins. A single task with no facts, method, order, or check is an Action. */
export function classifyStudioSupply(utterance: string): StudioSupplyKind {
  const text = utterance.trim();
  if ((/다음|→|순서대로|워크플로/.test(text)) && stepsFrom(text).length >= 2) return "workflow";
  if (/검사|검증|통과해야|틀리면/.test(text)) return "verification";
  if (/방법|가이드|어떻게|지식|쓸 때/.test(text)) return "knowledge";
  if (/사실|데이터|표\b|종가|기록:/.test(text) || pairs(text).length > 0) return "data";
  return "action";
}

export function buildStudioSupply(utterance: string, kind = classifyStudioSupply(utterance)): StudioSupply {
  const name = utterance.trim().replace(/\s+/g, " ").slice(0, 80);
  const id = supplyId(kind, name);
  if (kind === "action") {
    return { kind, id, version: VERSION, name, input: { request: "string" }, output: { result: "string" }, permissions: [] };
  }
  if (kind === "data") {
    const found = pairs(utterance);
    const records = found.length
      ? [Object.fromEntries(found.map(([key, value]) => [key, /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value]))]
      : [];
    const schema = Object.fromEntries(
      (found.length ? found : [["value", ""]]).map(([key, value]) => [key, /^-?\d+(\.\d+)?$/.test(value) ? "number" : "string"] as const),
    );
    return { kind, id, version: VERSION, name, source: "개발자 입력", schema, records };
  }
  if (kind === "knowledge") {
    return { kind, id, version: VERSION, name, domain: name.slice(0, 24), steps: stepsFrom(utterance) };
  }
  if (kind === "workflow") {
    const parts = stepsFrom(utterance);
    return {
      kind,
      id,
      version: VERSION,
      name,
      steps: parts.map((part, index) => ({ actionId: supplyId("action", part), ...(index > 0 ? { after: supplyId("action", parts[index - 1]!) } : {}) })),
    };
  }
  return { kind, id, version: VERSION, name, targetId: id, rules: ["output_schema"] };
}

export function validateStudioSupply(supply: StudioSupply): string[] {
  const errors: string[] = [];
  if (!supply.id || !supply.version || !supply.name) errors.push("id, version, name이 필요합니다.");
  if (supply.kind === "action" && !supply.output.result) errors.push("실행에는 output.result가 필요합니다.");
  if (supply.kind === "data" && (!supply.source || Object.keys(supply.schema).length === 0)) errors.push("사실에는 source와 schema가 필요합니다.");
  if (supply.kind === "knowledge" && supply.steps.length === 0) errors.push("방법에는 steps가 필요합니다.");
  if (supply.kind === "workflow" && supply.steps.length < 2) errors.push("순서는 두 단계 이상이어야 합니다.");
  if (supply.kind === "verification" && supply.rules.length === 0) errors.push("검사에는 rules가 필요합니다.");
  return errors;
}

export function studioSupplyPath(supply: StudioSupply): string {
  if (supply.kind === "action") return "action.json";
  if (supply.kind === "data") return `data/${supply.id}.json`;
  if (supply.kind === "knowledge") return `knowledge/${supply.id}.json`;
  if (supply.kind === "workflow") return "workflow.json";
  return "verification.json";
}

export type StudioSupplySlot = { kind: StudioSupplyKind; label: string; present: boolean; path: string | null; name: string | null };

/** One page. Chat, files, runs, artifacts, and action history stay together. */
export type StudioWorkspace = {
  id: string;
  title: string;
  kind: StudioSupplyKind;
  files: string[];
  conversation: string[];
  runs: string[];
  artifacts: string[];
  history: string[];
};

export type StudioRoute =
  | { decision: "stay"; workspaceId: string }
  | { decision: "open"; kind: StudioSupplyKind; title: string }
  | { decision: "propose"; kind: StudioSupplyKind; title: string; reason: string }
  | { decision: "link"; fromId: string; toId: string; result: string };

const STAY_CUE = /이 파일|이 시트|여기서|이어서|방금|그대로|현재 작업|같은 파일|만 추출|만 보여|만 바꿔|다시 해/;
const METHOD_CUE = /다른 방법|새로운 방법|방법론|아이디어|설계해|예측하는/;
const FACT_CUE = /얼마|규모|시장|조사해|몇 /;
const LINK_CUE = /적용|가져와|반영|전달/;

function workspaceTitle(utterance: string): string {
  return utterance
    .replace(/해 줘|해주세요|만들어 줘|알려 줘|추출해 줘/g, "")
    .replace(/[?？!！].*$/g, "")
    .trim()
    .slice(0, 40);
}

function sharesTopic(utterance: string, title: string): boolean {
  const tokens = title.split(/\s+/).filter((token) => token.length >= 2);
  return tokens.some((token) => utterance.includes(token));
}

/**
 * Pick the page for one utterance.
 * A related instruction stays. An independent fact or method opens a page.
 * An unclear utterance is proposed. A selected result is linked, not copied as a new page.
 */
export function routeStudioWorkspace(
  utterance: string,
  current: Pick<StudioWorkspace, "id" | "title" | "kind">,
  others: Array<Pick<StudioWorkspace, "id" | "title">> = [],
): StudioRoute {
  const text = utterance.trim();
  const title = workspaceTitle(text);
  const stay = STAY_CUE.test(text);
  const method = METHOD_CUE.test(text);
  const asksFact = FACT_CUE.test(text);
  const mentioned = others.find((item) => text.includes(item.title));

  if (LINK_CUE.test(text) && mentioned) {
    return { decision: "link", fromId: current.id, toId: mentioned.id, result: title };
  }
  if (stay && (method || asksFact)) {
    return { decision: "propose", kind: method ? "knowledge" : "data", title, reason: "현재 파일 작업과 새 조사가 함께 있습니다." };
  }
  if (method) return { decision: "open", kind: "knowledge", title };
  if (asksFact) return { decision: "open", kind: "data", title };
  if (stay || sharesTopic(text, current.title)) return { decision: "stay", workspaceId: current.id };
  return { decision: "propose", kind: classifyStudioSupply(text), title, reason: "현재 작업과의 연결이 분명하지 않습니다." };
}

/** Pass one selected result from one page to another. The source page stays open. */
export function linkStudioResult(fromId: string, toId: string, result: string): StudioRoute {
  return { decision: "link", fromId, toId, result };
}

export function createStudioWorkspace(id: string, title: string, kind: StudioSupplyKind): StudioWorkspace {
  return { id, title, kind, files: [], conversation: [], runs: [], artifacts: [], history: [] };
}

function pageResult(page: StudioWorkspace): string {
  return page.artifacts.at(-1) || page.conversation.at(-1) || page.title;
}

/**
 * Apply one utterance to the open pages.
 * A new fact or method page is added beside the current page.
 * A proposal changes nothing until the person confirms.
 * A link copies one result line and leaves the source page open.
 */
export function applyStudioPageRoute(
  pages: StudioWorkspace[],
  activeId: string,
  utterance: string,
  createId: () => string,
): {
  pages: StudioWorkspace[];
  activeId: string;
  proposal: { kind: StudioSupplyKind; title: string; reason: string; utterance: string } | null;
  receiveOn: string | null;
} {
  const current = pages.find((page) => page.id === activeId) ?? pages[0];
  if (!current) {
    const created = createStudioWorkspace(createId(), workspaceTitle(utterance) || "새 작업", "action");
    created.conversation = [utterance];
    return { pages: [created], activeId: created.id, proposal: null, receiveOn: created.id };
  }
  const route = routeStudioWorkspace(
    utterance,
    current,
    pages.filter((page) => page.id !== current.id),
  );
  if (route.decision === "propose") {
    return {
      pages,
      activeId,
      proposal: { kind: route.kind, title: route.title, reason: route.reason, utterance },
      receiveOn: null,
    };
  }
  if (route.decision === "link") {
    const source = pages.find((page) => page.id === route.fromId);
    const target = pages.find((page) => page.id === route.toId);
    const result = source ? pageResult(source) : route.result;
    const line = source && target ? `${source.title}에서 가져왔습니다: ${result}` : route.result;
    return {
      pages: pages.map((page) =>
        page.id === route.toId
          ? { ...page, conversation: [...page.conversation, line], history: [...page.history, `link:${route.fromId}`] }
          : page,
      ),
      activeId: route.toId,
      proposal: null,
      receiveOn: null,
    };
  }
  if (route.decision === "open") {
    const created = createStudioWorkspace(createId(), route.title || "새 작업", route.kind);
    created.conversation = [utterance];
    created.history = [`open:${current.id}`];
    return { pages: [...pages, created], activeId: created.id, proposal: null, receiveOn: created.id };
  }
  return {
    pages: pages.map((page) =>
      page.id === route.workspaceId
        ? { ...page, conversation: [...page.conversation, utterance], history: [...page.history, "stay"] }
        : page,
    ),
    activeId: route.workspaceId,
    proposal: null,
    receiveOn: route.workspaceId,
  };
}
