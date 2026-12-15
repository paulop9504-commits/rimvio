import type { DiscoveryHit } from "@/lib/action-platform/discovery";
import { parseCompanyNames } from "@/lib/action-platform/providers/stock-quote";
import type { ActionManifest } from "@/lib/action-platform/types";

export type CompositionNode = {
  actionId: string;
  name: string;
  reason: string;
  dependsOn: string[];
  parallelGroup: number;
};

export type CompositionPlan = {
  nodes: CompositionNode[];
  notes: string[];
  schemaWarnings: string[];
};

function outputKeys(action: ActionManifest): string[] {
  return Object.keys(action.outputSchema.properties ?? {});
}

function inputKeys(action: ActionManifest): string[] {
  return Object.keys(action.inputSchema.properties ?? {});
}

/** Soft compatibility: shared property names or generic artifact→consumer. */
export function schemasCompatible(producer: ActionManifest, consumer: ActionManifest): {
  ok: boolean;
  overlap: string[];
  detail: string;
} {
  const out = new Set(outputKeys(producer));
  const inn = inputKeys(consumer);
  const overlap = inn.filter((key) => out.has(key));
  if (overlap.length > 0) {
    return { ok: true, overlap, detail: `overlap:${overlap.join(",")}` };
  }
  // Artifact producers can feed office-style consumers later; mark soft link
  const producesFile = producer.effects.some((effect) => /xlsx|file|artifact|report/i.test(effect));
  const consumesData = consumer.effects.some((effect) => /analy|report|xlsx|write/i.test(effect));
  if (producesFile && consumesData) {
    return { ok: true, overlap: ["artifact"], detail: "soft:artifact→consumer" };
  }
  // Independent fetch actions: no dependency required
  return { ok: false, overlap: [], detail: "no_schema_overlap" };
}

/**
 * Compose Hub Actions into an execution graph.
 * Does not open Studio files — Manifest I/O only.
 */
export function composeActionPlan(hits: DiscoveryHit[], maxActions = 4): CompositionPlan {
  if (hits.length === 0) {
    return { nodes: [], notes: ["Hub Discovery 결과 없음"], schemaWarnings: [] };
  }

  const exclusive = (action: ActionManifest) =>
    action.permissions.some((permission) => permission.destructive && permission.requiresConfirmation);

  // Destructive confirmed Actions never auto-compose with other Actions
  if (hits[0] && exclusive(hits[0].action)) {
    return {
      nodes: [
        {
          actionId: hits[0].action.id,
          name: hits[0].action.name,
          reason: `exclusive destructive · score ${hits[0].score}`,
          dependsOn: [],
          parallelGroup: 0,
        },
      ],
      notes: [
        "Agent는 Hub Registry Manifest만 사용합니다. Studio 소스 코드를 실행하지 않습니다.",
        "파괴적 Action은 단독 Composition만 허용합니다.",
      ],
      schemaWarnings: [],
    };
  }

  // Keep strong matches only — avoid chaining unrelated catalog Actions (e.g. research + commerce).
  const topScore = hits[0]!.score;
  const floor = Math.max(topScore * 0.55, topScore - 6);
  const strong = hits.filter((hit) => hit.score >= floor && !exclusive(hit.action));

  // Prefer diverse intents among strong hits; keep top scores
  const selected: DiscoveryHit[] = [];
  const seenIntent = new Set<string>();
  for (const hit of strong) {
    if (selected.length >= maxActions) break;
    const key = hit.action.intent || hit.action.id;
    if (seenIntent.has(key) && selected.length > 0) continue;
    seenIntent.add(key);
    selected.push(hit);
  }
  if (selected.length === 0) {
    const fallback = hits.find((hit) => !exclusive(hit.action)) ?? hits[0]!;
    selected.push(fallback);
  }

  const notes: string[] = [
    "Agent는 Hub Registry Manifest만 사용합니다. Studio 소스 코드를 실행하지 않습니다.",
  ];
  const schemaWarnings: string[] = [];
  const nodes: CompositionNode[] = [];

  // First wave: independent data fetchers in parallel group 0
  // Second wave: analysis/report that soft-depends on prior outputs
  const fetchers = selected.filter(
    (hit) =>
      !/analy|report|write_xlsx|office/i.test(hit.action.intent) &&
      !hit.action.steps.some((step) => step.type === "write_xlsx" && hit.action.steps.length === 1),
  );
  const writers = selected.filter((hit) => !fetchers.includes(hit));

  const wave0 = fetchers.length > 0 ? fetchers : selected.slice(0, 1);
  const wave1 = writers.filter((hit) => !wave0.includes(hit));

  for (const hit of wave0) {
    nodes.push({
      actionId: hit.action.id,
      name: hit.action.name,
      reason: `discover score ${hit.score} (${hit.reasons.slice(0, 3).join(", ") || "match"})`,
      dependsOn: [],
      parallelGroup: 0,
    });
  }

  for (const hit of wave1) {
    const dependsOn: string[] = [];
    for (const prior of wave0) {
      const match = schemasCompatible(prior.action, hit.action);
      if (match.ok) dependsOn.push(prior.action.id);
      else schemaWarnings.push(`${prior.action.id}→${hit.action.id}: ${match.detail}`);
    }
    nodes.push({
      actionId: hit.action.id,
      name: hit.action.name,
      reason: `compose after ${dependsOn.join(",") || "independent"} · score ${hit.score}`,
      dependsOn,
      parallelGroup: dependsOn.length ? 1 : 0,
    });
  }

  // If everything landed in wave0 only, still emit plan
  if (nodes.length === 0) {
    const hit = selected[0]!;
    nodes.push({
      actionId: hit.action.id,
      name: hit.action.name,
      reason: `single Action · score ${hit.score}`,
      dependsOn: [],
      parallelGroup: 0,
    });
  }

  notes.push(
    `plan ${nodes.length} Action(s) · parallel groups ${[...new Set(nodes.map((node) => node.parallelGroup))].join(",")}`,
  );
  return { nodes, notes, schemaWarnings };
}

export function shapeInputForAction(
  action: ActionManifest,
  utterance: string,
  priorOutputs: Record<string, Record<string, unknown>>,
): { input: Record<string, unknown>; note: string } {
  // Prefer chaining prior outputs when keys match
  const input: Record<string, unknown> = {};
  const required = action.inputSchema.required ?? Object.keys(action.inputSchema.properties ?? {});
  for (const key of required) {
    for (const output of Object.values(priorOutputs)) {
      if (key in output && input[key] === undefined) input[key] = output[key];
    }
  }

  if (action.inputSchema.properties.confirmation?.type === "boolean" && typeof input.confirmation !== "boolean") {
    input.confirmation = false;
    return {
      input,
      note: `Hub Action ${action.id} · confirmation=false (확인 전 · OS 명령은 Runtime만)`,
    };
  }

  if (action.steps.some((step) => step.type === "stock_brief") && action.inputSchema.properties.companies) {
    const companies = Array.isArray(input.companies)
      ? (input.companies as string[])
      : parseCompanyNames(utterance);
    input.companies = companies;
    input.market = typeof input.market === "string" ? input.market : "KRX";
    input.requested_fields = Array.isArray(input.requested_fields)
      ? input.requested_fields
      : ["price", "symbol", "asOf", "source"];
    input.output_format = typeof input.output_format === "string" ? input.output_format : "xlsx";
    return {
      input,
      note: `Hub Action ${action.id} · companies=${companies.join(",") || "(none)"}`,
    };
  }

  if (action.intent === "price_compare_xlsx" || action.id === "commerce.price-compare") {
    if (typeof input.query !== "string") {
      const named = ["이어폰", "키보드", "갤럭시"].find((item) => utterance.includes(item));
      input.query = named ?? "이어폰";
      return {
        input,
        note: named
          ? `Hub Action ${action.id} · query=${named}`
          : `Hub Action ${action.id} · 상품명 없어 샘플 query=이어폰`,
      };
    }
    return { input, note: `Hub Action ${action.id} · query=${String(input.query)}` };
  }

  // Schema-driven optional fills from NL (property names — never Action-id branches).
  const props = action.inputSchema.properties ?? {};
  if (props.subject && (input.subject === undefined || input.subject === "")) {
    if (/우주선|spaceship/i.test(utterance)) input.subject = "spaceship";
    else if (/건물|building|house/i.test(utterance)) input.subject = "building";
    else if (/사각형|네모|세모|삼각형|동그라미|원형|rectangle|square|triangle|circle/i.test(utterance)) {
      input.subject = "shape";
    }
    else if (/로켓|rocket/i.test(utterance)) input.subject = "rocket";
    else if (/자동차|car/i.test(utterance)) input.subject = "car";
    else if (/별|star/i.test(utterance)) input.subject = "star";
  }
  if (props.color && (input.color === undefined || input.color === "")) {
    if (/빨간|빨강|red/i.test(utterance)) input.color = "red";
    else if (/파란|blue/i.test(utterance)) input.color = "blue";
  }
  if (props.saveLocation && (input.saveLocation === undefined || input.saveLocation === "")) {
    if (/바탕\s*화면|desktop/i.test(utterance)) input.saveLocation = "desktop";
  }
  // Phase 2.5 capability resolve
  if (action.intent === "capability_resolve" || action.id === "capability.resolve") {
    if (props.query && (input.query === undefined || input.query === "")) {
      input.query = utterance;
    }
    if (props.approveActionCreate && /(생성|만들어|만들어줘|create\s*action|승인\s*생성)/i.test(utterance)) {
      input.approveActionCreate = true;
    }
    if (props.approvePublish && /(배포|publish|허브\s*등록)/i.test(utterance)) {
      input.approvePublish = true;
    }
    if (props.fixture && /fixture|샘플/i.test(utterance)) input.fixture = true;
  }

  // Phase 2.4 software acquire
  if (action.intent === "software_acquire" || action.id === "software.discover-install") {
    if (props.query && (input.query === undefined || input.query === "")) {
      input.query = utterance;
    }
    if (props.fixture && /fixture|샘플/i.test(utterance)) input.fixture = true;
    if (props.confirmInstall && /(승인|확인|install\s*ok|설치\s*진행)/i.test(utterance)) {
      input.confirmInstall = true;
    }
    if (props.confirmAdmin && /(관리자|admin|uac)/i.test(utterance)) {
      input.confirmAdmin = true;
    }
  }

  // Phase 2.3 CSV merge — extract folder path or fixture flag
  if (action.intent === "csv_merge_xlsx" || action.id === "data.csv-merge-xlsx") {
    if (props.fixture && /fixture|샘플|테스트\s*데이터/i.test(utterance)) {
      input.fixture = true;
    }
    if (props.sourceDir && (input.sourceDir === undefined || input.sourceDir === "")) {
      const quoted = utterance.match(/["']([^"']+)["']/);
      const winPath = utterance.match(/([A-Za-z]:\\[^\s]+)/);
      const unixPath = utterance.match(/(\/(?:tmp|Users|home|var)[^\s]+)/);
      if (quoted?.[1]) input.sourceDir = quoted[1];
      else if (winPath?.[1]) input.sourceDir = winPath[1];
      else if (unixPath?.[1]) input.sourceDir = unixPath[1];
    }
    if (props.confirmOverwrite && /덮어|overwrite|강제\s*저장/i.test(utterance)) {
      input.confirmOverwrite = true;
    }
  }
  if (props.op && (input.op === undefined || input.op === "")) {
    if (/list_dir|목록|list\s*dir|디렉터리/i.test(utterance)) input.op = "list_dir";
    else if (/read_file|읽어|파일\s*읽/i.test(utterance)) input.op = "read_file";
    else if (/write_file|써|파일\s*쓰/i.test(utterance)) input.op = "write_file";
    else if (/launch_app|실행|textedit|preview|finder|calculator/i.test(utterance)) input.op = "launch_app";
    else input.op = "status";
  }
  if (props.appId && (input.appId === undefined || input.appId === "")) {
    if (/textedit|텍스트\s*편집/i.test(utterance)) input.appId = "textedit";
    else if (/preview|미리보기/i.test(utterance)) input.appId = "preview";
    else if (/finder|파인더/i.test(utterance)) input.appId = "finder";
    else if (/calculator|계산기/i.test(utterance)) input.appId = "calculator";
  }
  if (props.content && (input.content === undefined || input.content === "")) {
    input.content = utterance;
  }

  // Generic Hub extensibility: fill missing required strings from NL (no Action-id branches).
  for (const key of required) {
    const spec = action.inputSchema.properties[key];
    if (spec?.type === "string" && (input[key] === undefined || input[key] === "")) {
      input[key] = utterance;
    }
  }

  if (action.inputSchema.properties.sector && typeof input.sector !== "string") {
    input.sector =
      utterance.includes("반도체") || utterance.toLowerCase().includes("semiconductor") ? "반도체" : "반도체";
    return {
      input,
      note: `Hub Action ${action.id} · sector=${String(input.sector)} (fixture unless live approved)`,
    };
  }

  return {
    input,
    note: `Hub Action ${action.id} · fields=${Object.keys(input).join(",") || "(none)"}`,
  };
}
