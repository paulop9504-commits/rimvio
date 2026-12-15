/**
 * Windows Local Runtime — desktop Paint interact (allowlisted).
 * Never interpolates free-form user text into a shell.
 * Real OS mode requires allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1.
 * Phase 2.2: real mode opens external mspaint + UI Interact Adapter strokes + verified BMP evidence.
 */
import { deflateSync } from "node:zlib";
import { spawn } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveProviderApiKey } from "@/lib/action-platform/llm/secrets";
import { isCreatorRegisteredSubject, isSpecificPlanPhrase, validateStrokeWire } from "@/lib/action-platform/drawing-plan";
import {
  interactDrawInPaint,
  verifyPaintBmpArtifact,
  type PaintUiInteractDeps,
} from "@/lib/action-platform/windows-ui-interact";

export const PAINT_SUBJECTS = ["rocket", "car", "star", "spaceship", "building", "shape"] as const;
export const PAINT_COLORS = ["red", "blue", "green", "black"] as const;

export type PaintSubject = (typeof PAINT_SUBJECTS)[number];
export type BakedPaintSubject = "rocket" | "car" | "star";
export type PaintColor = (typeof PAINT_COLORS)[number];

export type WindowsPaintMode = "dry_run" | "real";

export type WindowsPaintResult = {
  accepted: boolean;
  status:
    | "dry_run"
    | "opened_paint"
    | "saved"
    | "drawn"
    | "rejected"
    | "unsupported_platform"
    | "spawn_failed"
    | "ui_interact_failed"
    | "verify_failed";
  message: string;
  dryRun: boolean;
  subject: string;
  color: PaintColor;
  imagePath: string | null;
  paintOpened: boolean;
  uiInteracted: boolean;
  format: "svg" | "bmp" | "png";
  image: string;
  verifyDetail?: string;
};

const COLOR_RGB: Record<PaintColor, [number, number, number]> = {
  red: [225, 29, 72],
  blue: [37, 99, 235],
  green: [22, 163, 74],
  black: [15, 23, 42],
};

export function resolvePaintMode(options: {
  dryRun?: boolean;
  allowRealDesktop?: boolean;
}): WindowsPaintMode {
  if (
    options.allowRealDesktop === true &&
    process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1" &&
    options.dryRun !== true
  ) {
    return "real";
  }
  return "dry_run";
}

/** Unknown, empty, and dragon stay null. They are not drawn as a rocket. */
export function normalizePaintSubject(raw: unknown): PaintSubject | null {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s.includes("spaceship") || s.includes("우주선")) return "spaceship";
  if (s.includes("building") || s.includes("house") || s.includes("건물")) return "building";
  if (
    s === "shape" ||
    s.includes("도형") ||
    /사각형|네모|세모|삼각형|동그라미|원형|rectangle|square|triangle|circle|(?:^|[^\uac00-\ud7a3])원(?![가-힣])/i.test(s)
  ) {
    return "shape";
  }
  if (s.includes("car") || s.includes("자동차")) return "car";
  if (s.includes("star") || s.includes("별")) return "star";
  if (s.includes("rocket") || s.includes("로켓")) return "rocket";
  return null;
}

export function isBakedPaintSubject(subject: string): subject is BakedPaintSubject {
  return subject === "rocket" || subject === "car" || subject === "star";
}

export function normalizePaintColor(raw: unknown): PaintColor {
  const s = String(raw ?? "red").toLowerCase();
  if (s.includes("blue") || s.includes("파란")) return "blue";
  if (s.includes("green") || s.includes("초록")) return "green";
  if (s.includes("black") || s.includes("검정")) return "black";
  return "red";
}

export function buildPaintSvg(subject: PaintSubject, color: PaintColor): string {
  if (subject === "spaceship") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><text x="8" y="24" font-size="14">spaceship plan</text></svg>`;
  }
  if (subject === "building") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><text x="8" y="24" font-size="14">building plan</text></svg>`;
  }
  if (subject === "shape") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><text x="8" y="24" font-size="14">shape plan</text></svg>`;
  }
  const [r, g, b] = COLOR_RGB[color];
  const fill = `rgb(${r},${g},${b})`;
  if (subject === "car") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect x="40" y="70" width="160" height="40" fill="${fill}"/><circle cx="80" cy="120" r="18" fill="#334155"/><circle cx="160" cy="120" r="18" fill="#334155"/></svg>`;
  }
  if (subject === "star") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><polygon points="100,20 120,80 180,80 130,115 150,175 100,140 50,175 70,115 20,80 80,80" fill="${fill}"/></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><polygon points="120,24 160,120 80,120" fill="${fill}"/><rect x="95" y="120" width="50" height="100" fill="${fill}"/><circle cx="120" cy="150" r="14" fill="#e2e8f0"/></svg>`;
}

/** Reference silhouette in 0..1, y downward. Shared by the BMP and the Paint strokes. */
export function paintContains(subject: PaintSubject, x: number, y: number): boolean {
  if (subject === "spaceship" || subject === "building" || subject === "shape") return false;
  if (subject === "car") {
    const body = x >= 0.08 && x <= 0.92 && y >= 0.46 && y <= 0.7;
    const cabin = x >= 0.28 && x <= 0.62 && y >= 0.3 && y <= 0.5 && (y >= 0.38 || Math.abs(x - 0.45) <= 0.12 + (y - 0.3) * 0.4);
    const wheel = (cx: number) => {
      const dx = (x - cx) / 0.09;
      const dy = (y - 0.7) / 0.09;
      return dx * dx + dy * dy <= 1;
    };
    return body || cabin || wheel(0.28) || wheel(0.74);
  }
  if (subject === "star") {
    const poly: Array<[number, number]> = [
      [0.5, 0.08], [0.61, 0.38], [0.94, 0.38], [0.67, 0.58], [0.78, 0.92],
      [0.5, 0.7], [0.22, 0.92], [0.33, 0.58], [0.06, 0.38], [0.39, 0.38],
    ];
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]!;
      const [xj, yj] = poly[j]!;
      const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 0.00001) + xi;
      if (hit) inside = !inside;
    }
    return inside;
  }
  if (y >= 0.06 && y < 0.32) {
    const t = (y - 0.06) / 0.26;
    return Math.abs(x - 0.5) <= 0.03 + t * 0.15;
  }
  if (y >= 0.32 && y < 0.74 && Math.abs(x - 0.5) <= 0.13) return true;
  if (y >= 0.56 && y < 0.8) {
    const t = (y - 0.56) / 0.24;
    const dist = Math.abs(x - 0.5);
    return dist <= 0.13 + t * 0.22 && dist >= 0.08;
  }
  return false;
}

/** Horizontal fills of the reference, in 0..1. These are what Paint actually strokes. */
export function planReferenceStrokes(subject: PaintSubject): Array<[number, number, number, number]> {
  const rows = 22;
  const cols = 56;
  const strokes: Array<[number, number, number, number]> = [];
  for (let row = 0; row < rows; row++) {
    const y = 0.06 + ((row + 0.5) / rows) * 0.86;
    let run: number | null = null;
    for (let col = 0; col <= cols; col++) {
      const inside = col < cols && paintContains(subject, col / cols, y);
      if (inside && run === null) run = col / cols;
      if (!inside && run !== null) {
        const x2 = (col - 1) / cols;
        if (x2 - run >= 0.04) strokes.push([Number(run.toFixed(3)), Number(y.toFixed(3)), Number(x2.toFixed(3)), Number(y.toFixed(3))]);
        run = null;
      }
    }
  }
  return strokes;
}

export function encodeReferenceStrokes(strokes: Array<[number, number, number, number]>): string {
  return strokes
    .map(([a, b, c, d]) => [a, b, c, d].map((n) => Math.min(0.97, Math.max(0.03, n)).toFixed(3)).join(","))
    .join(";");
}

/** How much of the planned strokes show up as ink in the saved BMP. */
export function scoreReferenceMatch(
  bmp: Buffer,
  strokes: Array<[number, number, number, number]>,
): { hitRate: number; samples: number } {
  if (bmp.byteLength < 54 || bmp.toString("ascii", 0, 2) !== "BM") return { hitRate: 0, samples: 0 };
  const width = bmp.readInt32LE(18);
  const height = Math.abs(bmp.readInt32LE(22));
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const inkNear = (nx: number, ny: number): boolean => {
    const px = Math.round(nx * (width - 1));
    const py = Math.round(ny * (height - 1));
    for (let dy = -6; dy <= 6; dy += 3) {
      for (let dx = -6; dx <= 6; dx += 3) {
        const x = Math.min(width - 1, Math.max(0, px + dx));
        const fileY = height - 1 - Math.min(height - 1, Math.max(0, py + dy));
        const offset = 54 + fileY * rowSize + x * 3;
        if (offset + 2 >= bmp.byteLength) continue;
        const b = bmp[offset]!;
        const g = bmp[offset + 1]!;
        const r = bmp[offset + 2]!;
        if (r < 230 || g < 230 || b < 230) return true;
      }
    }
    return false;
  };
  let hits = 0;
  let samples = 0;
  for (const [x1, y1, x2] of strokes) {
    for (const t of [0.25, 0.5, 0.75]) {
      samples += 1;
      if (inkNear(x1 + (x2 - x1) * t, y1)) hits += 1;
    }
  }
  return { hitRate: samples ? hits / samples : 0, samples };
}

/** Minimal 24-bit BMP (no deps) — rocket/car/star silhouette. */
export function buildPaintBmp(subject: BakedPaintSubject, color: PaintColor): Buffer {
  const width = 120;
  const height = 160;
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelSize = rowSize * height;
  const fileSize = 54 + pixelSize;
  const buf = Buffer.alloc(fileSize, 0);
  buf.write("BM", 0);
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  const [cr, cg, cb] = COLOR_RGB[color];
  const bg = [15, 23, 42];

  const inShape = (x: number, y: number): boolean => {
    const yy = height - 1 - y;
    return paintContains(subject, (x + 0.5) / width, (yy + 0.5) / height);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = 54 + y * rowSize + x * 3;
      const [r, g, b] = inShape(x, y) ? [cr, cg, cb] : bg;
      buf[offset] = b;
      buf[offset + 1] = g;
      buf[offset + 2] = r;
    }
  }
  return buf;
}

/** White canvas BMP for mspaint to open before UI strokes. */
export function buildBlankPaintBmp(width = 640, height = 480): Buffer {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelSize = rowSize * height;
  const fileSize = 54 + pixelSize;
  const buf = Buffer.alloc(fileSize, 0);
  buf.write("BM", 0);
  buf.writeUInt32LE(fileSize, 2);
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
  return buf;
}

const ILLUSTRATION_PROMPTS: Record<BakedPaintSubject, string> = {
  rocket:
    "One polished picture-book illustration of a single cartoon rocket ship, three-quarter view, red body, round blue window, silver fins, small orange flame, soft shading, centered, plain white background, no text, no letters, no watermark",
  car:
    "One polished picture-book illustration of a single cute side-view car, red body, two black wheels with silver hubs, windows, headlights, soft shading, centered, plain white background, no text, no letters, no watermark",
  star:
    "One polished picture-book illustration of a single large five-point gold star with soft shading and a thin outline, centered, plain white background, no text, no letters, no watermark",
};

async function openAiKey(): Promise<string | null> {
  const resolved = await resolveProviderApiKey("openai");
  if (resolved.key) return resolved.key;
  try {
    const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env.development.local");
    const text = await readFile(envFile, "utf8");
    const line = text.split(/\r?\n/).find((row) => row.startsWith("OPENAI_API_KEY="));
    if (!line) return null;
    let value = line.slice("OPENAI_API_KEY=".length).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value || null;
  } catch {
    return null;
  }
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([len, body, tail]);
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const dest = y * (1 + width * 3);
    raw[dest] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), dest + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blend(rgb: Uint8Array, width: number, x: number, y: number, color: [number, number, number], cover: number) {
  if (cover <= 0 || x < 0 || y < 0 || x >= width) return;
  const height = rgb.length / (width * 3);
  if (y >= height) return;
  const i = (y * width + x) * 3;
  const a = Math.min(1, cover);
  rgb[i] = Math.round(rgb[i]! * (1 - a) + color[0] * a);
  rgb[i + 1] = Math.round(rgb[i + 1]! * (1 - a) + color[1] * a);
  rgb[i + 2] = Math.round(rgb[i + 2]! * (1 - a) + color[2] * a);
}

function fillCircle(rgb: Uint8Array, size: number, cx: number, cy: number, rx: number, ry: number, color: [number, number, number]) {
  const x0 = Math.max(0, Math.floor(cx - rx - 1));
  const x1 = Math.min(size - 1, Math.ceil(cx + rx + 1));
  const y0 = Math.max(0, Math.floor(cy - ry - 1));
  const y1 = Math.min(size - 1, Math.ceil(cy + ry + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const d = Math.sqrt(dx * dx + dy * dy);
      blend(rgb, size, x, y, color, Math.min(1, (1.05 - d) * rx * 0.35));
    }
  }
}

function fillPolygon(rgb: Uint8Array, size: number, points: Array<[number, number]>, color: [number, number, number]) {
  let minY = size;
  let maxY = 0;
  for (const [, y] of points) {
    minY = Math.min(minY, Math.floor(y));
    maxY = Math.max(maxY, Math.ceil(y));
  }
  for (let y = Math.max(0, minY); y <= Math.min(size - 1, maxY); y++) {
    const hits: number[] = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i]!;
      const [xj, yj] = points[j]!;
      if (yi > y !== yj > y) hits.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
    hits.sort((a, b) => a - b);
    for (let k = 0; k + 1 < hits.length; k += 2) {
      const start = Math.max(0, Math.ceil(hits[k]!));
      const end = Math.min(size - 1, Math.floor(hits[k + 1]!));
      for (let x = start; x <= end; x++) blend(rgb, size, x, y, color, 1);
    }
  }
}

const ILLUSTRATION_SIZE = 640;

/** Flat color id for one illustration pixel. 0 is paper. */
function inkBucket(r: number, g: number, b: number): number {
  if (r > 235 && g > 235 && b > 235) return 0;
  if (r > 220 && g > 180 && b < 160) return 4;
  if (r > 200 && g > 70 && g < 190 && b < 100) return 3;
  if (b > 200 && g > 160 && r < 220) return 2;
  if (r < 70 && g < 70 && b < 100) return 6;
  if (r > 90 && r < 190 && g < 80 && b < 80) return 5;
  if (r > 150 && g < 100 && b < 100) return 1;
  return 0;
}

function clampUnit(n: number): string {
  return Math.min(0.97, Math.max(0.03, n)).toFixed(3);
}

/** Same pixels the pointer traces. Not written into Paint as a finished file. */
function paintIllustrationRgb(subject: BakedPaintSubject): Uint8Array {
  const size = ILLUSTRATION_SIZE;
  const rgb = new Uint8Array(size * size * 3);
  rgb.fill(248);
  const s = (n: number) => n * size;
  if (subject === "car") {
    fillPolygon(rgb, size, [[s(0.12), s(0.58)], [s(0.22), s(0.48)], [s(0.78), s(0.48)], [s(0.9), s(0.58)], [s(0.9), s(0.7)], [s(0.12), s(0.7)]], [220, 38, 38]);
    fillPolygon(rgb, size, [[s(0.32), s(0.5)], [s(0.4), s(0.34)], [s(0.62), s(0.34)], [s(0.7), s(0.5)]], [185, 28, 28]);
    fillPolygon(rgb, size, [[s(0.36), s(0.48)], [s(0.42), s(0.37)], [s(0.5), s(0.37)], [s(0.52), s(0.48)]], [186, 230, 253]);
    fillPolygon(rgb, size, [[s(0.54), s(0.48)], [s(0.56), s(0.37)], [s(0.64), s(0.37)], [s(0.68), s(0.48)]], [186, 230, 253]);
    fillCircle(rgb, size, s(0.3), s(0.7), s(0.09), s(0.09), [30, 41, 59]);
    fillCircle(rgb, size, s(0.72), s(0.7), s(0.09), s(0.09), [30, 41, 59]);
    fillCircle(rgb, size, s(0.3), s(0.7), s(0.04), s(0.04), [203, 213, 225]);
    fillCircle(rgb, size, s(0.72), s(0.7), s(0.04), s(0.04), [203, 213, 225]);
    fillCircle(rgb, size, s(0.82), s(0.56), s(0.025), s(0.02), [254, 240, 138]);
  } else if (subject === "star") {
    fillPolygon(
      rgb,
      size,
      [[0.5, 0.1], [0.61, 0.38], [0.92, 0.38], [0.67, 0.56], [0.76, 0.88], [0.5, 0.68], [0.24, 0.88], [0.33, 0.56], [0.08, 0.38], [0.39, 0.38]].map(
        ([x, y]) => [s(x), s(y)],
      ),
      [250, 204, 21],
    );
  } else {
    fillPolygon(rgb, size, [[s(0.5), s(0.64)], [s(0.36), s(0.86)], [s(0.44), s(0.78)], [s(0.5), s(0.96)], [s(0.56), s(0.78)], [s(0.64), s(0.86)]], [249, 115, 22]);
    fillPolygon(rgb, size, [[s(0.46), s(0.66)], [s(0.42), s(0.82)], [s(0.5), s(0.74)], [s(0.58), s(0.82)], [s(0.54), s(0.66)]], [250, 204, 21]);
    fillCircle(rgb, size, s(0.5), s(0.22), s(0.13), s(0.13), [220, 38, 38]);
    fillPolygon(rgb, size, [[s(0.37), s(0.22)], [s(0.63), s(0.22)], [s(0.63), s(0.68)], [s(0.37), s(0.68)]], [220, 38, 38]);
    fillPolygon(rgb, size, [[s(0.37), s(0.5)], [s(0.2), s(0.74)], [s(0.37), s(0.68)]], [153, 27, 27]);
    fillPolygon(rgb, size, [[s(0.63), s(0.5)], [s(0.8), s(0.74)], [s(0.63), s(0.68)]], [153, 27, 27]);
    fillCircle(rgb, size, s(0.5), s(0.38), s(0.055), s(0.065), [125, 211, 252]);
    fillCircle(rgb, size, s(0.48), s(0.36), s(0.018), s(0.02), [255, 255, 255]);
  }
  return rgb;
}

/** Filled picture kept for a future image-model file. The live path does not open this. */
export function renderLocalIllustration(subject: BakedPaintSubject): Buffer {
  const rgb = paintIllustrationRgb(subject);
  return encodeRgbPng(ILLUSTRATION_SIZE, ILLUSTRATION_SIZE, rgb);
}

/**
 * Pointer plan: color, then a horizontal stroke on every ink row.
 * Rows are 1px apart in the 640 reference so a 1px pencil fills instead of leaving stripes.
 * Digits only. 1 red, 2 blue, 3 orange, 4 yellow, 5 dark red, 6 black.
 */
export function planMouseStrokes(subject: BakedPaintSubject): string {
  const size = ILLUSTRATION_SIZE;
  const rgb = paintIllustrationRgb(subject);
  const at = (x: number, y: number): number => {
    const i = (y * size + x) * 3;
    return inkBucket(rgb[i] ?? 0, rgb[i + 1] ?? 0, rgb[i + 2] ?? 0);
  };
  const parts: string[] = [];
  for (const bucket of [3, 4, 5, 1, 2, 6]) {
    for (let y = 0; y < size; y += 1) {
      let run: number | null = null;
      for (let x = 0; x <= size; x++) {
        const inside = x < size && at(x, y) === bucket;
        if (inside && run === null) run = x;
        if (!inside && run !== null) {
          const x2 = x - 1;
          if (x2 - run >= 6) {
            const yn = y / (size - 1);
            parts.push(
              `${bucket}:${clampUnit(run / (size - 1))},${clampUnit(yn)},${clampUnit(x2 / (size - 1))},${clampUnit(yn)}`,
            );
          }
          run = null;
        }
      }
    }
  }
  return parts.join(";");
}

/** Picture-model illustration. Subject is an enum, never a raw utterance. */
export async function generatePaintIllustration(
  subject: BakedPaintSubject,
): Promise<{ bytes: Buffer; model: string } | { error: string }> {
  const key = await openAiKey();
  if (!key) return { error: "OPENAI_API_KEY가 없어 그림을 만들지 못했습니다" };
  const models = ["gpt-image-1", "dall-e-3"];
  const errors: string[] = [];
  for (const model of models) {
    const attempts = model === "gpt-image-1" ? [{ quality: "high" }, {}] : [{}];
    for (const extra of attempts) {
      try {
        const response = await fetch("https://api.openai.com/v1/images/generations", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            prompt: ILLUSTRATION_PROMPTS[subject],
            size: "1024x1024",
            n: 1,
            ...extra,
          }),
          signal: AbortSignal.timeout(90_000),
        });
        const payload = (await response.json()) as {
          error?: { message?: string };
          data?: Array<{ b64_json?: string; url?: string }>;
        };
        if (!response.ok) {
          errors.push(`${model}: ${(payload.error?.message || `HTTP ${response.status}`).slice(0, 140)}`);
          continue;
        }
        const row = payload.data?.[0];
        if (row?.b64_json) return { bytes: Buffer.from(row.b64_json, "base64"), model };
        if (row?.url) {
          const image = await fetch(row.url, { signal: AbortSignal.timeout(60_000) });
          if (!image.ok) {
            errors.push(`${model}: image download HTTP ${image.status}`);
            continue;
          }
          return { bytes: Buffer.from(await image.arrayBuffer()), model };
        }
        errors.push(`${model}: image response had no bytes`);
      } catch (error) {
        errors.push(`${model}: ${error instanceof Error ? error.message.slice(0, 140) : "image request failed"}`);
      }
    }
  }
  return { error: [...new Set(errors)].slice(-2).join(" | ") || "image request failed" };
}

function objectParticle(label: string): string {
  const last = label.charCodeAt(label.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return "을";
  return (last - 0xac00) % 28 === 0 ? "를" : "을";
}

function spawnMspaint(imagePath: string): Promise<{ ok: boolean; detail: string; pid?: number }> {
  return new Promise((resolve) => {
    const exe = "C:\\Windows\\System32\\mspaint.exe";
    const child = spawn(exe, [imagePath], {
      windowsHide: false,
      shell: false,
      detached: true,
      stdio: "ignore",
    });
    const pid = child.pid;
    child.unref();
    child.on("error", (error) => resolve({ ok: false, detail: error.message }));
    setTimeout(() => resolve({ ok: Boolean(pid), detail: pid ? "mspaint launched" : "mspaint pid missing", pid }), 800);
  });
}

export async function runWindowsPaint(input: {
  subject?: unknown;
  color?: unknown;
  mode: WindowsPaintMode;
  workDir: string;
  /** Creator stroke wire. Baked subjects fall back to planMouseStrokes when this is omitted. */
  strokePlan?: string;
  /** Stored creator plan. Unknown subjects stay rejected unless this is set. */
  registeredPlan?: boolean;
  /** Short display name from the plan trigger. Not interpolated into a shell. */
  planLabel?: string;
  /** Test seam for UI interact */
  uiDeps?: PaintUiInteractDeps;
  /** Test seam — avoid launching real mspaint in unit tests. */
  spawnPaint?: (imagePath: string) => Promise<{ ok: boolean; detail: string; pid?: number }>;
  /** When true, skip UI interact and only open evidence BMP (tests). */
  skipUiInteract?: boolean;
}): Promise<WindowsPaintResult> {
  const normalized = normalizePaintSubject(input.subject);
  const slug = String(input.subject ?? "").trim().toLowerCase();
  const strokeText = typeof input.strokePlan === "string" ? input.strokePlan : "";
  const wire = strokeText ? validateStrokeWire(strokeText) : { ok: false as const, errors: ["plan strokes are empty"] };
  const registered = input.registeredPlan === true && isCreatorRegisteredSubject(slug) && wire.ok;
  const subject = normalized ?? (registered ? slug : null);
  const color = normalizePaintColor(input.color);
  const planLabel = typeof input.planLabel === "string" && isSpecificPlanPhrase(input.planLabel) ? input.planLabel.trim() : "";
  if (!subject) {
    return {
      accepted: false,
      status: "rejected",
      message: "그림 대상을 확인하지 못했습니다. 빈 값이나 모르는 대상을 로켓으로 그리지 않습니다.",
      dryRun: input.mode === "dry_run",
      subject: "invalid",
      color,
      imagePath: null,
      paintOpened: false,
      uiInteracted: false,
      format: "svg",
      image: "",
    };
  }
  const svg = normalized
    ? buildPaintSvg(normalized, color)
    : `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><text x="8" y="24" font-size="14">creator plan</text></svg>`;

  if (process.platform !== "win32" && input.mode === "real") {
    return {
      accepted: false,
      status: "unsupported_platform",
      message: "실제 Paint OS 조작은 Windows에서만 지원됩니다.",
      dryRun: false,
      subject,
      color,
      imagePath: null,
      paintOpened: false,
      uiInteracted: false,
      format: "svg",
      image: svg,
    };
  }

  if (input.mode === "dry_run") {
    return {
      accepted: true,
      status: "dry_run",
      message:
        "Dry Run: Paint Interact 경로를 통과했습니다. 실제 mspaint/UI 조작은 실행되지 않았습니다. (실조작: allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1)",
      dryRun: true,
      subject,
      color,
      imagePath: null,
      paintOpened: false,
      uiInteracted: false,
      format: "svg",
      image: svg,
    };
  }

  await mkdir(input.workDir, { recursive: true });
  const subjectLabel =
    planLabel ||
    (subject === "car"
      ? "자동차"
      : subject === "star"
        ? "별"
        : subject === "spaceship"
          ? "우주선"
          : subject === "building"
            ? "건물"
            : subject === "shape"
              ? "도형"
              : subject === "rocket"
                ? "로켓"
                : subject);
  const strokePlan =
    (typeof input.strokePlan === "string" && input.strokePlan.trim()) ||
    (isBakedPaintSubject(subject) ? planMouseStrokes(subject) : "");
  const strokeCount = strokePlan ? strokePlan.split(";").length : 0;
  if (!strokePlan) {
    return {
      accepted: false,
      status: "rejected",
      message: `${subjectLabel}${objectParticle(subjectLabel)} 칠할 획이 없어 그림판을 성공으로 처리하지 않습니다.`,
      dryRun: false,
      subject,
      color,
      imagePath: null,
      paintOpened: false,
      uiInteracted: false,
      format: "bmp",
      image: svg,
    };
  }
  const blankName = registered
    ? `rimvio-paint-canvas-${subject}-plan.bmp`
    : `rimvio-paint-canvas-${subject}-${color}.bmp`;
  const blankPath = path.join(input.workDir, blankName);
  await writeFile(blankPath, buildBlankPaintBmp());

  const launch = input.spawnPaint ?? spawnMspaint;
  const launched = await launch(blankPath);
  if (!launched.ok) {
    return {
      accepted: false,
      status: "spawn_failed",
      message: `mspaint 실행 실패: ${launched.detail}`,
      dryRun: false,
      subject,
      color,
      imagePath: blankPath,
      paintOpened: false,
      uiInteracted: false,
      format: "bmp",
      image: svg,
    };
  }

  const mocked = Boolean(input.spawnPaint || input.uiDeps);
  let uiInteracted = false;
  let perception = "";
  if (!input.skipUiInteract) {
    if (!mocked && !launched.pid) {
      return {
        accepted: false,
        status: "spawn_failed",
        message: "mspaint 프로세스를 확인하지 못해 다른 창에 그리지 않았습니다.",
        dryRun: false,
        subject,
        color,
        imagePath: blankPath,
        paintOpened: false,
        uiInteracted: false,
        format: "bmp",
        image: svg,
      };
    }
    const ui = await interactDrawInPaint(
      {
        subject,
        color,
        workDir: input.workDir,
        savePath: blankPath,
        targetPid: launched.pid,
        strokePlan,
      },
      input.uiDeps,
    );
    uiInteracted = ui.uiInteracted;
    perception = ui.perception ?? "";
    if (!ui.ok) {
      return {
        accepted: false,
        status: "ui_interact_failed",
        message: `${ui.message} (mspaint는 열렸을 수 있으나 UI 그리기 검증 실패 — 성공으로 처리하지 않습니다)`,
        dryRun: false,
        subject,
        color,
        imagePath: blankPath,
        paintOpened: true,
        uiInteracted,
        format: "bmp",
        image: svg,
      };
    }
  } else if (process.env.RIMVIO_PAINT_SKIP_UI === "1") {
    uiInteracted = false;
  }

  // Mocked UI never touches the open file. Tests still need a colored BMP.
  // Live success is the file Paint saved, not a second pre-drawn picture.
  if (mocked && uiInteracted && isBakedPaintSubject(subject)) {
    await writeFile(blankPath, buildPaintBmp(subject, color));
  }

  const verified = await verifyPaintBmpArtifact(blankPath);
  if (!mocked && verified.coloredPixels < 1500) {
    return {
      accepted: false,
      status: "verify_failed",
      message: `${subjectLabel}${objectParticle(subjectLabel)} 마우스로 ${strokeCount}획 칠했지만 저장 파일에 그림이 거의 없습니다 (${verified.coloredPixels}px). 성공으로 처리하지 않습니다.`,
      dryRun: false,
      subject,
      color,
      imagePath: blankPath,
      paintOpened: true,
      uiInteracted,
      format: "bmp",
      image: svg,
      verifyDetail: verified.detail,
    };
  }
  if (!verified.ok) {
    return {
      accepted: false,
      status: "verify_failed",
      message: `연 그림판 파일에 그림이 저장되지 않았습니다: ${blankName} (${verified.detail})`,
      dryRun: false,
      subject,
      color,
      imagePath: blankPath,
      paintOpened: true,
      uiInteracted,
      format: "bmp",
      image: svg,
      verifyDetail: verified.detail,
    };
  }

  // Real path requires UI interact unless explicit test skip
  if (!input.skipUiInteract && !uiInteracted) {
    return {
      accepted: false,
      status: "ui_interact_failed",
      message: "UI Interact가 수행되지 않아 실작업 완료로 처리하지 않습니다.",
      dryRun: false,
      subject,
      color,
      imagePath: blankPath,
      paintOpened: true,
      uiInteracted: false,
      format: "bmp",
      image: svg,
    };
  }

  let desktopPath: string | null = null;
  if (!mocked) {
    const desktop = path.join(os.homedir(), "Desktop");
    try {
      await mkdir(desktop, { recursive: true });
      desktopPath = path.join(desktop, blankName);
      await copyFile(blankPath, desktopPath);
    } catch {
      desktopPath = null;
    }
  }

  const realUi = uiInteracted && !input.skipUiInteract;
  return {
    accepted: true,
    status: realUi ? "drawn" : "saved",
    message: realUi
      ? `${subjectLabel}${objectParticle(subjectLabel)} 그림판 하얀 도화지 위에서 마우스로 ${strokeCount}획 칠했습니다. ${perception || blankName}`
      : `그림판 파일을 검증했습니다 (UI Interact skip). ${desktopPath ?? blankPath}`,
    dryRun: false,
    subject,
    color,
    imagePath: desktopPath ?? blankPath,
    paintOpened: true,
    uiInteracted,
    format: "bmp",
    image: svg,
    verifyDetail: verified.detail,
  };
}
