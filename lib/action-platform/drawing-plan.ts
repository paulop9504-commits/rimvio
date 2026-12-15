/**
 * Creator drawing plans. Data only: color index, normalized points, region boxes.
 * The mouse runtime accepts the compiled stroke string. This module does not launch Paint.
 */

export const DRAWING_SUBJECTS = ["rocket", "car", "star", "spaceship", "building", "shape"] as const;
export type DrawingSubject = (typeof DRAWING_SUBJECTS)[number];
export type BakedDrawingSubject = "rocket" | "car" | "star";

/** Paint palette slots the pointer script already clicks. */
export const PAINT_PALETTE = {
  red: 1,
  blue: 2,
  orange: 3,
  yellow: 4,
  dark_red: 5,
  black: 6,
} as const;

export type PaletteColor = keyof typeof PAINT_PALETTE;

export const SPACESHIP_DEFAULT_PALETTE: Record<"body" | "wings" | "windows" | "engines", PaletteColor> = {
  body: "blue",
  wings: "red",
  windows: "yellow",
  engines: "black",
};

export const SPACESHIP_PALETTE_POLICY = "spaceship_default_v1";

const STROKE_WIRE =
  /^(?:[1-6]:)\d\.\d{3},\d\.\d{3},\d\.\d{3},\d\.\d{3}(?:;(?:[1-6]:)\d\.\d{3},\d\.\d{3},\d\.\d{3},\d\.\d{3})*$/;

const PLAN_KEYS = new Set([
  "specVersion",
  "planId",
  "executor",
  "subject",
  "canvas",
  "strokeCount",
  "strokes",
  "regions",
  "expectedAppearance",
  "palettePolicy",
  "source",
  "defaultedParts",
  "mappedColors",
  "triggers",
]);

const MAX_STROKES = 2000;
const MAX_STROKE_CHARS = 100_000;

export type PlanRegion = {
  id: string;
  color: PaletteColor;
  colorIndex: number;
  box: { x0: number; y0: number; x1: number; y1: number };
};

export const CREATOR_PLAN_POLICY = "creator_registered_v1";

const OWNED_PLAN_TRIGGERS = new Set([
  "로켓",
  "우주선",
  "건물",
  "집",
  "자동차",
  "별",
  "사각형",
  "네모",
  "세모",
  "삼각형",
  "동그라미",
  "원형",
  "도형",
  "rocket",
  "spaceship",
  "building",
  "house",
  "car",
  "star",
  "rectangle",
  "square",
  "triangle",
  "circle",
  "shape",
  "paint",
  "그림판",
  "mspaint",
]);

export type StoredDrawingPlan = {
  specVersion: "1";
  planId: string;
  executor: "windows_pointer_v1";
  subject: string;
  source: "trusted_planner" | "creator";
  canvas: { width: 1; height: 1 };
  strokeCount: number;
  strokes: string;
  regions: PlanRegion[];
  expectedAppearance: Partial<Record<string, PaletteColor>>;
  palettePolicy?: string;
  defaultedParts?: string[];
  mappedColors?: string[];
  /** Phrases that select this registered plan. Compiler subjects do not use this. */
  triggers?: string[];
};

export function isCreatorRegisteredSubject(subject: string): boolean {
  return /^[a-z][a-z0-9_]{1,24}$/.test(subject) && !DRAWING_SUBJECTS.includes(subject as DrawingSubject);
}

export function creatorTriggerError(trigger: string): string | null {
  const value = trigger.trim();
  if (!/^[\uac00-\ud7a3a-zA-Z0-9][\uac00-\ud7a3a-zA-Z0-9 ]{0,23}$/.test(value)) {
    return "plan trigger is not a short name";
  }
  if (OWNED_PLAN_TRIGGERS.has(value) || OWNED_PLAN_TRIGGERS.has(value.toLowerCase())) {
    return "plan trigger belongs to an existing picture";
  }
  if (/powershell|cmd\.exe|eval\s*\(|DllImport/i.test(value)) return "plan trigger contains a rejected token";
  return null;
}

/** Synonyms copied onto every paint package. They do not select one registered plan. */
export function isSpecificPlanPhrase(phrase: string): boolean {
  const value = phrase.trim();
  if (value.length < 2 || value.length > 24) return false;
  return !/^(그림판|paint|mspaint)$/i.test(value);
}

const PLAN_COLOR_KO: Record<PaletteColor, string> = {
  red: "빨강",
  blue: "파랑",
  orange: "주황",
  yellow: "노랑",
  dark_red: "어두운 빨강",
  black: "검정",
};

/** Colors named in a sentence. Unsupported names fail instead of being remapped. */
export function mentionedPlanColors(
  utterance: string,
): { ok: true; colors: PaletteColor[] } | { ok: false; reason: string } {
  if (/초록|녹색|\bgreen\b|보라|purple|분홍|pink|회색|\bgray\b|\bgrey\b/i.test(utterance)) {
    return { ok: false, reason: "팔레트에 없는 색입니다. 등록된 계획을 그리지 않았습니다." };
  }
  const rest = utterance.replace(/어두운\s*빨강|dark\s*red/gi, " ");
  const found: PaletteColor[] = [];
  const rows: Array<{ color: PaletteColor; re: RegExp }> = [
    { color: "dark_red", re: /어두운\s*빨강|dark\s*red/i },
    { color: "yellow", re: /노란|노랑|노랗|\byellow\b/i },
    { color: "orange", re: /주황|\borange\b/i },
    { color: "blue", re: /파란|파랑|파랗|\bblue\b/i },
    { color: "red", re: /빨간|빨강|빨갛|\bred\b/i },
    { color: "black", re: /검정|검은|\bblack\b/i },
  ];
  for (const row of rows) {
    const hay = row.color === "dark_red" ? utterance : rest;
    if (row.re.test(hay) && !found.includes(row.color)) found.push(row.color);
  }
  return { ok: true, colors: found };
}

export function registeredPlanColorConflict(plan: StoredDrawingPlan, utterance: string): string | null {
  const named = mentionedPlanColors(utterance);
  if (!named.ok) return named.reason;
  const have = [...new Set(Object.values(plan.expectedAppearance ?? {}))];
  const missing = named.colors.filter((color) => !have.includes(color));
  if (!missing.length) return null;
  const haveLabel = have.map((color) => PLAN_COLOR_KO[color] ?? color).join(", ");
  const missingLabel = missing.map((color) => PLAN_COLOR_KO[color] ?? color).join(", ");
  return `등록된 계획의 색은 ${haveLabel}입니다. ${missingLabel}으로 바꾸지 않고 그리지 않았습니다.`;
}

const PIECE_DOC_KEYS = new Set(["specVersion", "planId", "executor", "subject", "source", "triggers", "pieces", "checks"]);

/** Polygon pieces become the stroke wire once, at registration. The executor still sees strokes only. */
function compileCreatorPieces(
  value: Record<string, unknown>,
): { ok: true; plan: StoredDrawingPlan } | { ok: false; reason: string } {
  for (const key of Object.keys(value)) {
    if (!PIECE_DOC_KEYS.has(key)) return { ok: false, reason: `plan field not allowed: ${key}` };
  }
  if (value.specVersion !== "1") return { ok: false, reason: "plan.specVersion must be 1" };
  if (value.executor !== "windows_pointer_v1") return { ok: false, reason: "plan executor is not registered" };
  if (value.source !== "creator") return { ok: false, reason: "registered plan source must be creator" };
  if (!isCreatorRegisteredSubject(String(value.subject ?? ""))) {
    return { ok: false, reason: "이 대상은 등록 계획이 바꿀 수 없습니다. 로켓·우주선·건물·도형은 그대로 둡니다." };
  }
  if (typeof value.planId !== "string" || !/^[a-z0-9-]{1,48}$/.test(value.planId)) {
    return { ok: false, reason: "planId is not allowlisted" };
  }
  const pieces = value.pieces;
  if (!Array.isArray(pieces) || pieces.length < 1 || pieces.length > 8) {
    return { ok: false, reason: "registered plan needs 1 to 8 pieces" };
  }
  const compiledPieces: Array<{ id: string; color: PaletteColor; polygon: Array<[number, number]> }> = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    if (!piece || typeof piece !== "object" || Array.isArray(piece)) {
      return { ok: false, reason: "plan piece is not an object" };
    }
    const row = piece as Record<string, unknown>;
    const extra = Object.keys(row).filter((key) => key !== "id" && key !== "color" && key !== "polygon");
    if (extra.length) return { ok: false, reason: `plan piece field not allowed: ${extra[0]}` };
    const id = typeof row.id === "string" ? row.id : "";
    if (!/^[a-z][a-z0-9_]{0,24}$/.test(id) || id === "engines") {
      return { ok: false, reason: `region ${id || "?"} id is invalid` };
    }
    if (seen.has(id)) return { ok: false, reason: `region ${id} is duplicated` };
    seen.add(id);
    if (typeof row.color !== "string" || !(row.color in PAINT_PALETTE)) {
      return { ok: false, reason: `${id} 색은 팔레트 1–6에 없습니다. 다른 색으로 바꾸지 않았습니다.` };
    }
    if (!Array.isArray(row.polygon) || row.polygon.length < 3 || row.polygon.length > 12) {
      return { ok: false, reason: `${id} polygon is invalid` };
    }
    const polygon: Array<[number, number]> = [];
    for (const point of row.polygon) {
      if (!Array.isArray(point) || point.length !== 2 || !finiteUnit(Number(point[0])) || !finiteUnit(Number(point[1]))) {
        return { ok: false, reason: `${id} polygon point is out of range` };
      }
      polygon.push([Number(point[0]), Number(point[1])]);
    }
    compiledPieces.push({ id, color: row.color as PaletteColor, polygon });
  }
  if ("checks" in value) {
    const checks = value.checks;
    if (!Array.isArray(checks) || checks.length !== compiledPieces.length) {
      return { ok: false, reason: "검증은 조각마다 하나씩이어야 합니다." };
    }
    const seenChecks = new Set<string>();
    for (const check of checks) {
      if (!check || typeof check !== "object" || Array.isArray(check)) {
        return { ok: false, reason: "검증 항목이 객체가 아닙니다." };
      }
      const row = check as Record<string, unknown>;
      const extra = Object.keys(row).filter((key) => key !== "id" && key !== "color");
      if (extra.length) return { ok: false, reason: `검증 항목에 허용되지 않은 칸이 있습니다: ${extra[0]}` };
      const id = typeof row.id === "string" ? row.id : "";
      const piece = compiledPieces.find((item) => item.id === id);
      if (!piece || seenChecks.has(id)) return { ok: false, reason: `${id || "?"} 검증이 조각과 맞지 않습니다.` };
      seenChecks.add(id);
      if (row.color !== piece.color) {
        return { ok: false, reason: `${id} 검증 색이 조각과 다릅니다. 등록하지 않았습니다.` };
      }
    }
  }
  const compiled = compileShapePieces(compiledPieces);
  if (!compiled.strokes) return { ok: false, reason: "다각형에서 획이 나오지 않았습니다." };
  const expectedAppearance: Record<string, PaletteColor> = {};
  for (const piece of compiledPieces) expectedAppearance[piece.id] = piece.color;
  return {
    ok: true,
    plan: {
      specVersion: "1",
      planId: value.planId,
      executor: "windows_pointer_v1",
      subject: String(value.subject),
      source: "creator",
      canvas: { width: 1, height: 1 },
      strokeCount: compiled.strokeCount,
      strokes: compiled.strokes,
      regions: compiled.regions,
      expectedAppearance,
      palettePolicy: CREATOR_PLAN_POLICY,
      triggers: Array.isArray(value.triggers) ? (value.triggers as string[]) : [],
    },
  };
}

export function creatorDocumentHasChecks(raw: unknown): boolean {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return false;
    }
  }
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && "checks" in value);
}

/** A creator document. Compiler subjects stay on their existing planners. */
export function acceptCreatorPlan(raw: unknown): { ok: true; plan: StoredDrawingPlan } | { ok: false; reason: string } {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { ok: false, reason: "plan.json 이 아닙니다." };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "plan.json 이 객체가 아닙니다." };
  }
  const record = value as Record<string, unknown>;
  if ("pieces" in record) {
    if ("strokes" in record) return { ok: false, reason: "pieces 와 strokes 를 같이 두지 않습니다." };
    const compiled = compileCreatorPieces(record);
    if (!compiled.ok) return compiled;
    const gate = validateStoredDrawingPlan(compiled.plan);
    if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
    return { ok: true, plan: compiled.plan };
  }
  const plan = value as StoredDrawingPlan;
  if (!isCreatorRegisteredSubject(String(plan.subject ?? ""))) {
    return { ok: false, reason: "이 대상은 등록 계획이 바꿀 수 없습니다. 로켓·우주선·건물·도형은 그대로 둡니다." };
  }
  const gate = validateStoredDrawingPlan(plan);
  if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
  return { ok: true, plan };
}

type Point = [number, number];

function fmt(n: number): string {
  const clamped = Math.min(1, Math.max(0, n));
  return clamped.toFixed(3);
}

function finiteUnit(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Scanline fill. Each row is one allowlisted horizontal stroke. */
export function fillPolygonStrokes(polygon: Point[], colorIndex: number, step = 0.008): string[] {
  if (polygon.length < 3) return [];
  const minY = Math.min(...polygon.map((point) => point[1]));
  const maxY = Math.max(...polygon.map((point) => point[1]));
  const rows: string[] = [];
  for (let y = minY; y <= maxY + 1e-9; y += step) {
    const hits: number[] = [];
    for (let index = 0; index < polygon.length; index++) {
      const [x1, y1] = polygon[index]!;
      const [x2, y2] = polygon[(index + 1) % polygon.length]!;
      if (y1 === y2) continue;
      const crosses = (y1 <= y && y2 > y) || (y2 <= y && y1 > y);
      if (!crosses) continue;
      const t = (y - y1) / (y2 - y1);
      hits.push(x1 + t * (x2 - x1));
    }
    hits.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < hits.length; pair += 2) {
      const x0 = hits[pair]!;
      const x1 = hits[pair + 1]!;
      if (x1 - x0 < 0.012) continue;
      rows.push(`${colorIndex}:${fmt(x0)},${fmt(y)},${fmt(x1)},${fmt(y)}`);
    }
  }
  return rows;
}

export function parsePaintPartColors(utterance: string): {
  ok: true;
  parts: Partial<Record<PlanRegion["id"], PaletteColor>>;
  defaultedParts: Array<PlanRegion["id"]>;
  mappedColors: string[];
} | { ok: false; reason: string } {
  const parts: Partial<Record<PlanRegion["id"], PaletteColor>> = {};
  const mappedColors: string[] = [];
  const partOf = (clause: string): PlanRegion["id"] | null => {
    if (/본체|동체|몸통|\bbody\b/i.test(clause)) return "body";
    if (/날개|\bwings?\b/i.test(clause)) return "wings";
    if (/창문|유리창|\bwindows?\b/i.test(clause)) return "windows";
    if (/엔진|\bengines?\b/i.test(clause)) return "engines";
    return null;
  };
  const colorOf = (clause: string): PaletteColor | "gray" | "unsupported" | null => {
    if (/초록|녹색|\bgreen\b|보라|purple|분홍|pink/i.test(clause)) return "unsupported";
    if (/회색|\bgray\b|\bgrey\b/i.test(clause)) return "gray";
    if (/노란|노랑|노랗|\byellow\b/i.test(clause)) return "yellow";
    if (/주황|\borange\b/i.test(clause)) return "orange";
    if (/어두운\s*빨강|dark\s*red/i.test(clause)) return "dark_red";
    if (/파란|파랑|파랗|\bblue\b/i.test(clause)) return "blue";
    if (/빨간|빨강|빨갛|\bred\b/i.test(clause)) return "red";
    if (/검정|검은|\bblack\b/i.test(clause)) return "black";
    return null;
  };
  const assign = (part: PlanRegion["id"], color: PaletteColor | "gray" | "unsupported" | null) => {
    if (!color || parts[part]) return null;
    if (color === "unsupported") {
      return `${part} 색은 팔레트 1–6에 없습니다. 다른 색으로 바꾸지 않았습니다.`;
    }
    if (color === "gray") {
      parts[part] = "black";
      mappedColors.push(`${part}:gray→black`);
      return null;
    }
    parts[part] = color;
    return null;
  };
  const partRe = /본체|동체|몸통|날개|창문|유리창|엔진|\bbody\b|\bwings?\b|\bwindows?\b|\bengines?\b/gi;
  for (const match of utterance.matchAll(partRe)) {
    const part = partOf(match[0]);
    if (!part) continue;
    const start = match.index ?? 0;
    const boundary = /,|，|그리고|본체|동체|몸통|날개|창문|유리창|엔진|\bbody\b|\bwings?\b|\bwindows?\b|\bengines?\b/i;
    const before = (utterance.slice(0, start).split(boundary).pop() ?? "").slice(-16);
    const afterStart = start + match[0].length;
    const after = (utterance.slice(afterStart).split(boundary)[0] ?? "").slice(0, 16);
    const failure = assign(part, colorOf(before) ?? colorOf(after));
    if (failure) return { ok: false, reason: failure };
  }
  const defaultedParts = (Object.keys(SPACESHIP_DEFAULT_PALETTE) as Array<PlanRegion["id"]>).filter(
    (part) => !parts[part],
  );
  return { ok: true, parts, defaultedParts, mappedColors };
}

export function buildSpaceshipPlan(utterance = ""): { ok: true; plan: StoredDrawingPlan } | { ok: false; reason: string } {
  const parsed = parsePaintPartColors(utterance);
  if (!parsed.ok) return parsed;
  const palette = { ...SPACESHIP_DEFAULT_PALETTE, ...parsed.parts };
  const body: Point[] = [
    [0.58, 0.4],
    [0.42, 0.34],
    [0.28, 0.42],
    [0.28, 0.58],
    [0.42, 0.66],
    [0.58, 0.6],
  ];
  const upperWing: Point[] = [
    [0.4, 0.38],
    [0.16, 0.16],
    [0.34, 0.42],
  ];
  const lowerWing: Point[] = [
    [0.4, 0.62],
    [0.16, 0.84],
    [0.34, 0.58],
  ];
  const window: Point[] = [
    [0.44, 0.46],
    [0.52, 0.46],
    [0.52, 0.54],
    [0.44, 0.54],
  ];
  const engine: Point[] = [
    [0.18, 0.46],
    [0.26, 0.46],
    [0.26, 0.54],
    [0.18, 0.54],
  ];
  const strokes = [
    ...fillPolygonStrokes(body, PAINT_PALETTE[palette.body]),
    ...fillPolygonStrokes(upperWing, PAINT_PALETTE[palette.wings]),
    ...fillPolygonStrokes(lowerWing, PAINT_PALETTE[palette.wings]),
    ...fillPolygonStrokes(engine, PAINT_PALETTE[palette.engines]),
    ...fillPolygonStrokes(window, PAINT_PALETTE[palette.windows], 0.006),
  ];
  const wire = strokes.join(";");
  const regions: PlanRegion[] = [
    { id: "body", color: palette.body, colorIndex: PAINT_PALETTE[palette.body], box: { x0: 0.3, y0: 0.48, x1: 0.4, y1: 0.58 } },
    { id: "wings", color: palette.wings, colorIndex: PAINT_PALETTE[palette.wings], box: { x0: 0.24, y0: 0.26, x1: 0.34, y1: 0.36 } },
    { id: "windows", color: palette.windows, colorIndex: PAINT_PALETTE[palette.windows], box: { x0: 0.45, y0: 0.47, x1: 0.51, y1: 0.53 } },
    { id: "engines", color: palette.engines, colorIndex: PAINT_PALETTE[palette.engines], box: { x0: 0.19, y0: 0.47, x1: 0.25, y1: 0.53 } },
  ];
  const plan: StoredDrawingPlan = {
    specVersion: "1",
    planId: "paint-spaceship-basic",
    executor: "windows_pointer_v1",
    subject: "spaceship",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: strokes.length,
    strokes: wire,
    regions,
    expectedAppearance: { body: palette.body, wings: palette.wings, windows: palette.windows },
    palettePolicy: SPACESHIP_PALETTE_POLICY,
    defaultedParts: parsed.defaultedParts,
    mappedColors: parsed.mappedColors,
  };
  const gate = validateStoredDrawingPlan(plan);
  if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
  return { ok: true, plan };
}

export const BUILDING_DEFAULT_PALETTE: Record<"wall" | "roof" | "door" | "window", PaletteColor> = {
  wall: "yellow",
  roof: "red",
  door: "blue",
  window: "black",
};

export const BUILDING_PALETTE_POLICY = "building_parts_v1";

type ShapePiece = {
  id: PlanRegion["id"];
  color: PaletteColor;
  polygon: Point[];
  step?: number;
};

function innerBox(polygon: Point[]): PlanRegion["box"] {
  const xs = polygon.map((point) => point[0]);
  const ys = polygon.map((point) => point[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const mx = (x1 - x0) * 0.25;
  const my = (y1 - y0) * 0.25;
  return { x0: x0 + mx, y0: y0 + my, x1: x1 - mx, y1: y1 - my };
}

/** Compile polygon parts into the stroke wire windows_pointer_v1 already runs. */
export function compileShapePieces(pieces: ShapePiece[]): { strokes: string; regions: PlanRegion[]; strokeCount: number } {
  const strokes = pieces.flatMap((piece) =>
    fillPolygonStrokes(piece.polygon, PAINT_PALETTE[piece.color], piece.step ?? 0.008),
  );
  const regions: PlanRegion[] = pieces.map((piece) => ({
    id: piece.id,
    color: piece.color,
    colorIndex: PAINT_PALETTE[piece.color],
    box: innerBox(piece.polygon),
  }));
  return { strokes: strokes.join(";"), regions, strokeCount: strokes.length };
}

const SHAPE_IDS = ["shape1", "shape2", "shape3", "shape4"] as const;
type ComposedShapeId = (typeof SHAPE_IDS)[number];
type ComposedShapeKind = "rectangle" | "triangle" | "circle";
const SHAPE_FALLBACK_COLORS: PaletteColor[] = ["red", "blue", "yellow", "orange"];

export function utteranceRequestsComposableShape(utterance: string): boolean {
  return /사각형|네모|세모|삼각형|동그라미|원형|\brectangle\b|\bsquare\b|\btriangle\b|\bcircle\b|(?:^|[^\uac00-\ud7a3])원(?![가-힣])/i.test(
    utterance,
  );
}

function composedShapeKind(word: string): ComposedShapeKind | null {
  if (/사각형|네모|rectangle|square/i.test(word)) return "rectangle";
  if (/세모|삼각형|triangle/i.test(word)) return "triangle";
  if (/동그라미|원형|circle|^원$/i.test(word)) return "circle";
  return null;
}

function shapeColorOf(clause: string): PaletteColor | "gray" | "unsupported" | null {
  if (/초록|녹색|\bgreen\b|보라|purple|분홍|pink/i.test(clause)) return "unsupported";
  if (/회색|\bgray\b|\bgrey\b/i.test(clause)) return "gray";
  if (/노란|노랑|노랗|\byellow\b/i.test(clause)) return "yellow";
  if (/주황|\borange\b/i.test(clause)) return "orange";
  if (/어두운\s*빨강|dark\s*red/i.test(clause)) return "dark_red";
  if (/파란|파랑|파랗|\bblue\b/i.test(clause)) return "blue";
  if (/빨간|빨강|빨갛|\bred\b/i.test(clause)) return "red";
  if (/검정|검은|\bblack\b/i.test(clause)) return "black";
  return null;
}

function shapePolygon(kind: ComposedShapeKind, index: number, count: number): Point[] {
  const gutter = 0.08;
  const span = (1 - gutter * (count + 1)) / count;
  const x0 = gutter + index * (span + gutter);
  const x1 = x0 + span;
  const y0 = 0.3;
  const y1 = 0.76;
  const midX = (x0 + x1) / 2;
  if (kind === "rectangle") {
    return [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
  }
  if (kind === "triangle") {
    return [
      [x0, y1],
      [midX, y0],
      [x1, y1],
    ];
  }
  const cy = (y0 + y1) / 2;
  const rx = span / 2;
  const ry = (y1 - y0) / 2;
  const points: Point[] = [];
  for (let step = 0; step < 8; step++) {
    const angle = -Math.PI / 2 + (step / 8) * Math.PI * 2;
    points.push([midX + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
  }
  return points;
}

export function buildShapePlan(utterance = ""): { ok: true; plan: StoredDrawingPlan } | { ok: false; reason: string } {
  const wordRe =
    /사각형|네모|세모|삼각형|동그라미|원형|\brectangle\b|\bsquare\b|\btriangle\b|\bcircle\b|(?:^|[^\uac00-\ud7a3])원(?![가-힣])/gi;
  const matches = [...utterance.matchAll(wordRe)];
  if (matches.length === 0) return { ok: false, reason: "문장에서 사각형, 세모, 동그라미를 찾지 못했습니다." };
  if (matches.length > SHAPE_IDS.length) {
    return { ok: false, reason: "한 번에 그리는 도형은 4개까지입니다. 나머지를 빼지 않고 그리지 않았습니다." };
  }
  const boundary =
    /,|，|그리고|이랑|및|사각형|네모|세모|삼각형|동그라미|원형|\brectangle\b|\bsquare\b|\btriangle\b|\bcircle\b|(?:^|[^\uac00-\ud7a3])원(?![가-힣])/i;
  const pieces: ShapePiece[] = [];
  const defaultedParts: string[] = [];
  const mappedColors: string[] = [];
  const appearance: Partial<Record<ComposedShapeId, PaletteColor>> = {};
  for (let index = 0; index < matches.length; index++) {
    const match = matches[index]!;
    const kind = composedShapeKind(match[0].replace(/^[^\uac00-\ud7a3]/, ""));
    if (!kind) return { ok: false, reason: "도형 이름을 확인하지 못했습니다." };
    const start = match.index ?? 0;
    const before = (utterance.slice(0, start).split(boundary).pop() ?? "").slice(-16);
    const after = (utterance.slice(start + match[0].length).split(boundary)[0] ?? "").slice(0, 16);
    const color = shapeColorOf(before) ?? shapeColorOf(after);
    const id = SHAPE_IDS[index]!;
    if (color === "unsupported") {
      return { ok: false, reason: `${id} 색은 팔레트 1–6에 없습니다. 다른 색으로 바꾸지 않았습니다.` };
    }
    let palette: PaletteColor;
    if (color === "gray") {
      palette = "black";
      mappedColors.push(`${id}:gray→black`);
    } else if (color) {
      palette = color;
    } else {
      palette = SHAPE_FALLBACK_COLORS[index] ?? "black";
      defaultedParts.push(id);
    }
    appearance[id] = palette;
    pieces.push({ id, color: palette, polygon: shapePolygon(kind, index, matches.length) });
  }
  const compiled = compileShapePieces(pieces);
  const plan: StoredDrawingPlan = {
    specVersion: "1",
    planId: "paint-shape-utterance",
    executor: "windows_pointer_v1",
    subject: "shape",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: compiled.strokeCount,
    strokes: compiled.strokes,
    regions: compiled.regions,
    expectedAppearance: appearance,
    palettePolicy: "utterance_shapes_v1",
    defaultedParts,
    mappedColors,
  };
  const gate = validateStoredDrawingPlan(plan);
  if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
  return { ok: true, plan };
}

export function parseBuildingPartColors(utterance: string): {
  ok: true;
  parts: Partial<Record<keyof typeof BUILDING_DEFAULT_PALETTE, PaletteColor>>;
  defaultedParts: Array<keyof typeof BUILDING_DEFAULT_PALETTE>;
  mappedColors: string[];
} | { ok: false; reason: string } {
  const parts: Partial<Record<keyof typeof BUILDING_DEFAULT_PALETTE, PaletteColor>> = {};
  const mappedColors: string[] = [];
  const partOf = (word: string): keyof typeof BUILDING_DEFAULT_PALETTE | null => {
    if (/벽|\bwall\b/i.test(word)) return "wall";
    if (/지붕|\broof\b/i.test(word)) return "roof";
    if (/창문|\bwindow\b/i.test(word)) return "window";
    if (/문|\bdoor\b/i.test(word)) return "door";
    return null;
  };
  const colorOf = (clause: string): PaletteColor | "gray" | "unsupported" | null => {
    if (/초록|녹색|\bgreen\b|보라|purple|분홍|pink/i.test(clause)) return "unsupported";
    if (/회색|\bgray\b|\bgrey\b/i.test(clause)) return "gray";
    if (/노란|노랑|노랗|\byellow\b/i.test(clause)) return "yellow";
    if (/주황|\borange\b/i.test(clause)) return "orange";
    if (/어두운\s*빨강|dark\s*red/i.test(clause)) return "dark_red";
    if (/파란|파랑|파랗|\bblue\b/i.test(clause)) return "blue";
    if (/빨간|빨강|빨갛|\bred\b/i.test(clause)) return "red";
    if (/검정|검은|\bblack\b/i.test(clause)) return "black";
    return null;
  };
  const boundary = /,|，|그리고|벽|지붕|창문|문|\bwall\b|\broof\b|\bwindow\b|\bdoor\b/i;
  for (const match of utterance.matchAll(/벽|지붕|창문|문|\bwall\b|\broof\b|\bwindow\b|\bdoor\b/gi)) {
    const part = partOf(match[0]);
    if (!part || parts[part]) continue;
    const start = match.index ?? 0;
    const before = (utterance.slice(0, start).split(boundary).pop() ?? "").slice(-16);
    const after = (utterance.slice(start + match[0].length).split(boundary)[0] ?? "").slice(0, 16);
    const color = colorOf(before) ?? colorOf(after);
    if (color === "unsupported") {
      return { ok: false, reason: `${part} 색은 팔레트 1–6에 없습니다. 다른 색으로 바꾸지 않았습니다.` };
    }
    if (color === "gray") {
      parts[part] = "black";
      mappedColors.push(`${part}:gray→black`);
      continue;
    }
    if (color) parts[part] = color;
  }
  const defaultedParts = (Object.keys(BUILDING_DEFAULT_PALETTE) as Array<keyof typeof BUILDING_DEFAULT_PALETTE>).filter(
    (part) => !parts[part],
  );
  return { ok: true, parts, defaultedParts, mappedColors };
}

export function buildBuildingPlan(utterance = ""): { ok: true; plan: StoredDrawingPlan } | { ok: false; reason: string } {
  const parsed = parseBuildingPartColors(utterance);
  if (!parsed.ok) return parsed;
  const palette = { ...BUILDING_DEFAULT_PALETTE, ...parsed.parts };
  const wall: Point[] = [
    [0.32, 0.48],
    [0.72, 0.48],
    [0.72, 0.84],
    [0.32, 0.84],
  ];
  const roof: Point[] = [
    [0.26, 0.48],
    [0.52, 0.26],
    [0.78, 0.48],
  ];
  const door: Point[] = [
    [0.46, 0.64],
    [0.58, 0.64],
    [0.58, 0.84],
    [0.46, 0.84],
  ];
  const window: Point[] = [
    [0.36, 0.54],
    [0.46, 0.54],
    [0.46, 0.64],
    [0.36, 0.64],
  ];
  const compiled = compileShapePieces([
    { id: "wall", color: palette.wall, polygon: wall },
    { id: "roof", color: palette.roof, polygon: roof },
    { id: "door", color: palette.door, polygon: door },
    { id: "window", color: palette.window, polygon: window, step: 0.006 },
  ]);
  const plan: StoredDrawingPlan = {
    specVersion: "1",
    planId: "paint-building-basic",
    executor: "windows_pointer_v1",
    subject: "building",
    source: "creator",
    canvas: { width: 1, height: 1 },
    strokeCount: compiled.strokeCount,
    strokes: compiled.strokes,
    regions: compiled.regions,
    expectedAppearance: {
      wall: palette.wall,
      roof: palette.roof,
      door: palette.door,
      window: palette.window,
    },
    palettePolicy: BUILDING_PALETTE_POLICY,
    defaultedParts: parsed.defaultedParts,
    mappedColors: parsed.mappedColors,
  };
  const gate = validateStoredDrawingPlan(plan);
  if (!gate.ok) return { ok: false, reason: gate.errors.join("; ") };
  return { ok: true, plan };
}

export function validateStrokeWire(strokes: string): { ok: true; strokeCount: number } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!strokes) errors.push("plan strokes are empty");
  if (strokes.length > MAX_STROKE_CHARS) errors.push("plan payload is too large");
  if (/nan|infinity|powershell|cmd\.exe|eval\s*\(|DllImport/i.test(strokes)) errors.push("plan strokes contain a rejected token");
  if (errors.length) return { ok: false, errors };
  if (!STROKE_WIRE.test(strokes)) errors.push("plan strokes are not an allowlisted stroke list");
  const parts = strokes.split(";");
  if (parts.length > MAX_STROKES) errors.push("plan has too many strokes");
  for (const part of parts) {
    const body = part.slice(2);
    const nums = body.split(",").map((item) => Number(item));
    if (nums.length !== 4 || nums.some((item) => !finiteUnit(item))) {
      errors.push("plan stroke coordinate out of range");
      break;
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, strokeCount: parts.length };
}

export function validateStoredDrawingPlan(plan: StoredDrawingPlan): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  for (const key of Object.keys(plan)) {
    if (!PLAN_KEYS.has(key)) errors.push(`plan field not allowed: ${key}`);
  }
  if (plan.specVersion !== "1") errors.push("plan.specVersion must be 1");
  if (plan.executor !== "windows_pointer_v1") errors.push("plan executor is not registered");
  const registered = isCreatorRegisteredSubject(String(plan.subject ?? ""));
  if (!DRAWING_SUBJECTS.includes(plan.subject as DrawingSubject) && !registered) {
    errors.push("plan subject is not allowlisted");
  }
  if (plan.source !== "trusted_planner" && plan.source !== "creator") errors.push("plan source is not allowlisted");
  if (plan.canvas?.width !== 1 || plan.canvas?.height !== 1) errors.push("plan canvas must be normalized");
  const wire = validateStrokeWire(plan.strokes);
  if (!wire.ok) errors.push(...wire.errors);
  else if (wire.strokeCount !== plan.strokeCount) errors.push("plan strokeCount does not match strokes");
  if (registered) {
    if (plan.source !== "creator") errors.push("registered plan source must be creator");
    if (plan.palettePolicy !== CREATOR_PLAN_POLICY) errors.push("registered plan palettePolicy is not creator_registered_v1");
    const triggers = plan.triggers ?? [];
    if (triggers.length < 1 || triggers.length > 4) errors.push("registered plan needs 1 to 4 triggers");
    for (const trigger of triggers) {
      const reason = creatorTriggerError(trigger);
      if (reason) errors.push(reason);
    }
    if ((plan.regions?.length ?? 0) < 1 || (plan.regions?.length ?? 0) > 8) {
      errors.push("registered plan needs 1 to 8 regions");
    }
    if (plan.regions?.some((region) => region.id === "engines")) {
      errors.push("registered plan cannot use the engines region");
    }
  } else if (plan.triggers?.length) {
    errors.push("compiler plans do not carry triggers");
  }
  for (const region of plan.regions ?? []) {
    if (!/^[a-z][a-z0-9_]{0,24}$/.test(region.id)) errors.push(`region ${region.id} id is invalid`);
    const box = region.box;
    if (!box || !finiteUnit(box.x0) || !finiteUnit(box.y0) || !finiteUnit(box.x1) || !finiteUnit(box.y1) || box.x1 <= box.x0 || box.y1 <= box.y0) {
      errors.push(`region ${region.id} box is invalid`);
    }
    if (PAINT_PALETTE[region.color] !== region.colorIndex) errors.push(`region ${region.id} color index mismatch`);
    if (registered && plan.expectedAppearance?.[region.id] !== region.color) {
      errors.push(`region ${region.id} appearance mismatch`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

const INK_RGB: Record<number, [number, number, number]> = {
  1: [220, 38, 38],
  2: [37, 99, 235],
  3: [249, 115, 22],
  4: [250, 204, 21],
  5: [153, 27, 27],
  6: [20, 20, 20],
};

/** In-memory BMP of a creator plan. Used to test color checks without launching Paint. */
export function rasterizePlanToBmp(plan: StoredDrawingPlan, width = 200, height = 160): Buffer {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + rowSize * height, 0);
  buf.write("BM", 0);
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = 54 + y * rowSize + x * 3;
      buf[offset] = 255;
      buf[offset + 1] = 255;
      buf[offset + 2] = 255;
    }
  }
  const paint = (nx: number, ny: number, rgb: [number, number, number]) => {
    const x = Math.round(nx * (width - 1));
    const top = Math.round(ny * (height - 1));
    const fileY = height - 1 - top;
    for (let dy = -1; dy <= 1; dy++) {
      const y = fileY + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const px = x + dx;
        if (px < 0 || px >= width) continue;
        const offset = 54 + y * rowSize + px * 3;
        buf[offset] = rgb[2];
        buf[offset + 1] = rgb[1];
        buf[offset + 2] = rgb[0];
      }
    }
  };
  for (const part of plan.strokes.split(";")) {
    const colorIndex = Number(part.slice(0, 1));
    const rgb = INK_RGB[colorIndex];
    if (!rgb) continue;
    const [x1, y1, x2, y2] = part.slice(2).split(",").map(Number);
    const steps = 24;
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      paint(x1! + (x2! - x1!) * t, y1! + (y2! - y1!) * t, rgb);
    }
  }
  return buf;
}
