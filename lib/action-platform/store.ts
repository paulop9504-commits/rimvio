import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export function platformRoot(): string {
  const override = process.env.ACTION_PLATFORM_ROOT;
  return override ? path.resolve(override) : path.join(process.cwd(), "data", "action-platform");
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export function safeSegment(id: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,96}$/.test(id)) {
    throw new Error("허용되지 않는 id입니다.");
  }
  return id;
}

export function safeRelativeFile(rel: string): string {
  const normalized = rel.replaceAll("\\", "/");
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,160}$/.test(normalized) ||
    normalized.includes("..") ||
    normalized.split("/").some((part) => part.startsWith("."))
  ) {
    throw new Error("허용되지 않는 파일 경로입니다.");
  }
  const base = path.posix.basename(normalized);
  if (/\.env|secret|credential|\.pem$/i.test(base)) {
    throw new Error("비밀 파일은 저장할 수 없습니다.");
  }
  return normalized;
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function listChildDirs(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
