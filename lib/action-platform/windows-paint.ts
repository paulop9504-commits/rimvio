/**
 * Windows Local Runtime — desktop Paint interact (allowlisted).
 * Never interpolates free-form user text into a shell.
 * Real OS mode requires allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1.
 */
import { spawn } from "node:child_process";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const PAINT_SUBJECTS = ["rocket", "car", "star"] as const;
export const PAINT_COLORS = ["red", "blue", "green", "black"] as const;

export type PaintSubject = (typeof PAINT_SUBJECTS)[number];
export type PaintColor = (typeof PAINT_COLORS)[number];

export type WindowsPaintMode = "dry_run" | "real";

export type WindowsPaintResult = {
  accepted: boolean;
  status: "dry_run" | "opened_paint" | "saved" | "rejected" | "unsupported_platform" | "spawn_failed";
  message: string;
  dryRun: boolean;
  subject: PaintSubject;
  color: PaintColor;
  imagePath: string | null;
  paintOpened: boolean;
  format: "svg" | "bmp";
  image: string;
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

export function normalizePaintSubject(raw: unknown): PaintSubject {
  const s = String(raw ?? "rocket").toLowerCase();
  if (s.includes("car") || s.includes("자동차")) return "car";
  if (s.includes("star") || s.includes("별")) return "star";
  return "rocket";
}

export function normalizePaintColor(raw: unknown): PaintColor {
  const s = String(raw ?? "red").toLowerCase();
  if (s.includes("blue") || s.includes("파란")) return "blue";
  if (s.includes("green") || s.includes("초록")) return "green";
  if (s.includes("black") || s.includes("검정")) return "black";
  return "red";
}

export function buildPaintSvg(subject: PaintSubject, color: PaintColor): string {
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

/** Minimal 24-bit BMP (no deps) — rocket/car/star silhouette. */
export function buildPaintBmp(subject: PaintSubject, color: PaintColor): Buffer {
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
    if (subject === "rocket") {
      if (yy < 40 && Math.abs(x - 60) < (40 - yy) * 0.6) return true;
      if (yy >= 40 && yy < 110 && x >= 45 && x <= 75) return true;
      if (yy >= 110 && yy < 140 && ((x >= 30 && x <= 50) || (x >= 70 && x <= 90))) return true;
      return false;
    }
    if (subject === "car") {
      return yy >= 70 && yy <= 110 && x >= 20 && x <= 100;
    }
    // star approx
    const dx = x - 60;
    const dy = yy - 80;
    return Math.abs(dx) + Math.abs(dy) < 45 && Math.abs(dx * dy) < 900;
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

function spawnMspaint(imagePath: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const exe = "C:\\Windows\\System32\\mspaint.exe";
    const child = spawn(exe, [imagePath], {
      windowsHide: false,
      shell: false,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    child.on("error", (error) => resolve({ ok: false, detail: error.message }));
    // Paint stays open — treat successful spawn as acceptance
    setTimeout(() => resolve({ ok: true, detail: "mspaint launched" }), 200);
  });
}

export async function runWindowsPaint(input: {
  subject?: unknown;
  color?: unknown;
  mode: WindowsPaintMode;
  /** Workspace dir for artifacts (platform workspace preferred). */
  workDir: string;
}): Promise<WindowsPaintResult> {
  const subject = normalizePaintSubject(input.subject);
  const color = normalizePaintColor(input.color);
  const svg = buildPaintSvg(subject, color);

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
      format: "svg",
      image: svg,
    };
  }

  if (input.mode === "dry_run") {
    return {
      accepted: true,
      status: "dry_run",
      message:
        "Dry Run: Paint Interact 경로를 통과했습니다. 실제 mspaint는 실행되지 않았습니다. (실조작: allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1)",
      dryRun: true,
      subject,
      color,
      imagePath: null,
      paintOpened: false,
      format: "svg",
      image: svg,
    };
  }

  await mkdir(input.workDir, { recursive: true });
  const bmpName = `rimvio-paint-${subject}-${color}.bmp`;
  const bmpPath = path.join(input.workDir, bmpName);
  const bmp = buildPaintBmp(subject, color);
  await writeFile(bmpPath, bmp);

  const desktop = path.join(os.homedir(), "Desktop");
  let desktopPath: string | null = null;
  try {
    await mkdir(desktop, { recursive: true });
    desktopPath = path.join(desktop, bmpName);
    await copyFile(bmpPath, desktopPath);
  } catch {
    desktopPath = null;
  }

  const launched = await spawnMspaint(desktopPath ?? bmpPath);
  if (!launched.ok) {
    return {
      accepted: false,
      status: "spawn_failed",
      message: `mspaint 실행 실패: ${launched.detail}`,
      dryRun: false,
      subject,
      color,
      imagePath: desktopPath ?? bmpPath,
      paintOpened: false,
      format: "bmp",
      image: svg,
    };
  }

  return {
    accepted: true,
    status: desktopPath ? "saved" : "opened_paint",
    message: desktopPath
      ? `Paint에서 이미지를 열었고 Desktop에 저장했습니다: ${bmpName}`
      : `Paint에서 이미지를 열었습니다: ${bmpPath}`,
    dryRun: false,
    subject,
    color,
    imagePath: desktopPath ?? bmpPath,
    paintOpened: true,
    format: "bmp",
    image: svg,
  };
}
