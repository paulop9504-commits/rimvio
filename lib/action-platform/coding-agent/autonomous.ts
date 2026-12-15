/**
 * Deterministic Studio coding loop.
 * Reads the project, writes files, runs a command, and retries once when a
 * failing check reveals a single arithmetic fix. A model is not required.
 */

export type AutonomousStep =
  | { kind: "write"; path: string; contents: string }
  | { kind: "patch"; path: string; find: string; replace: string }
  | { kind: "run"; command: string }
  | { kind: "fail"; message: string };

type ProjectFile = { path: string; contents?: string };

const FENCE = /```([^\n`]*)\r?\n([\s\S]*?)```/g;
const RUN = /실행 `([^`]+)`/g;
const PATCH = /`([^`]+)`에서 `([^`]+)`를 `([^`]+)`로/;
const SUM = /합계|합산|총액|총합|\bsum\b/i;

function safePath(value: string): string | null {
  const path = value.trim().replace(/\\/g, "/");
  if (!path || path.startsWith("/") || path.includes("..")) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(path)) return null;
  return path;
}

function fenceFiles(request: string): Array<{ path: string; contents: string }> | null {
  const found: Array<{ path: string; contents: string }> = [];
  const matches = [...request.matchAll(FENCE)];
  if (!matches.length) return [];
  for (const match of matches) {
    const info = (match[1] ?? "").trim().split(/\s+/).filter(Boolean);
    const contents = (match[2] ?? "").replace(/\s+$/, "");
    if (!contents.trim()) return null;
    const named = info.find((part) => /\.[A-Za-z0-9]+$/.test(part));
    const before = request.slice(0, match.index ?? 0);
    const prior = before.match(/파일\s+`([^`]+)`\s*$/);
    const single = matches.length === 1 ? request.match(/\b([A-Za-z0-9_.-]+\.(?:py|js|mjs|cjs))\b/) : null;
    const lang = (info[0] ?? "").toLowerCase();
    const fallback = lang === "python" || lang === "py" ? "analysis.py" : lang === "js" || lang === "javascript" || lang === "node" ? "main.js" : null;
    const path = safePath(named ?? prior?.[1] ?? single?.[1] ?? (matches.length === 1 ? fallback ?? "" : ""));
    if (!path) return null;
    found.push({ path, contents: `${contents}\n` });
  }
  return found;
}

function csvTarget(request: string, files: ProjectFile[]): { path: string } | { message: string } | null {
  if (!SUM.test(request) || fenceFiles(request)?.length) return null;
  const csvs = files.map((file) => file.path).filter((file) => file.toLowerCase().endsWith(".csv"));
  const named = csvs.find((file) => request.includes(file) || request.includes(file.split("/").pop() ?? file));
  if (named) return { path: named };
  if (csvs.length === 1) return { path: csvs[0]! };
  if (csvs.length > 1) return { message: "표가 여러 개라 어떤 파일인지 지정해 주세요." };
  if (files.some((file) => file.path.toLowerCase().endsWith(".xlsx"))) {
    return { message: "합계는 CSV 표에서 계산합니다. xlsx만 있으면 계산하지 않습니다." };
  }
  return null;
}

function sumScript(csvPath: string): string {
  return `import csv
from pathlib import Path

path = Path(${JSON.stringify(csvPath)})
with path.open(encoding="utf-8-sig", newline="") as handle:
    rows = list(csv.DictReader(handle))
if not rows:
    raise SystemExit("빈 표입니다.")
total = None
for column in rows[0].keys():
    numbers = []
    numeric = True
    for row in rows:
        raw = (row.get(column) or "").replace(",", "").strip()
        if not raw:
            continue
        try:
            numbers.append(float(raw))
        except ValueError:
            numeric = False
            break
    if numeric and numbers:
        total = sum(numbers)
        break
if total is None:
    raise SystemExit("숫자 열이 없습니다.")
print(int(total) if float(total).is_integer() else total)
`;
}

export function planAutonomousCoding(request: string, files: ProjectFile[]): AutonomousStep[] | null {
  const steps: AutonomousStep[] = [];
  const fenced = fenceFiles(request);
  if (fenced === null) return [{ kind: "fail", message: "코드 블록의 파일 이름을 확인하지 못했습니다." }];
  for (const file of fenced) steps.push({ kind: "write", path: file.path, contents: file.contents });

  const patch = request.match(PATCH);
  if (patch) {
    const target = safePath(patch[1] ?? "");
    if (!target) return [{ kind: "fail", message: "수정할 파일 경로가 작업 공간 밖입니다." }];
    steps.push({ kind: "patch", path: target, find: patch[2] ?? "", replace: patch[3] ?? "" });
  }

  const runs = [...request.matchAll(RUN)].map((match) => match[1]?.trim() ?? "").filter(Boolean);
  if (!runs.length && /실행|돌려|\brun\b/i.test(request)) {
    const scripts = steps.filter((step) => step.kind === "write" && /\.(py|js|mjs|cjs)$/.test(step.path));
    const last = scripts.at(-1);
    if (last && last.kind === "write") {
      runs.push(`${last.path.endsWith(".py") ? "python" : "node"} ${last.path}`);
    }
  }
  for (const command of runs) steps.push({ kind: "run", command });

  const table = csvTarget(request, files);
  if (table && steps.length === 0) {
    if ("message" in table) return [{ kind: "fail", message: table.message }];
    const named = request.match(/\b([A-Za-z0-9_.-]+\.py)\b/);
    const outPath = safePath(named?.[1] ?? "analysis.py");
    if (!outPath) return [{ kind: "fail", message: "결과 파일 이름이 올바르지 않습니다." }];
    steps.push({ kind: "write", path: outPath, contents: sumScript(table.path) });
    steps.push({ kind: "run", command: `python ${outPath}` });
  }

  return steps.length ? steps : null;
}

const OPS: Record<string, (left: number, right: number) => number> = {
  "+": (left, right) => left + right,
  "-": (left, right) => left - right,
  "*": (left, right) => left * right,
  "/": (left, right) => (right === 0 ? Number.NaN : left / right),
};

/** One repair: the check prints expected N, and exactly one operator makes the two arguments equal N. */
export function arithmeticRepair(
  files: Array<{ path: string; contents: string }>,
  output: string,
): { path: string; find: string; replace: string } | null {
  const expected = output.match(/expected\s*:?\s*(-?\d+)/i);
  if (!expected) return null;
  const goal = Number(expected[1]);
  const calls = files.flatMap((file) =>
    [...file.contents.matchAll(/[A-Za-z_][\w]*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/g)].map((match) => ({
      left: Number(match[1]),
      right: Number(match[2]),
    })),
  );
  if (calls.length !== 1) return null;
  const call = calls[0]!;
  const operators = Object.entries(OPS).filter(([, apply]) => apply(call.left, call.right) === goal).map(([op]) => op);
  if (operators.length !== 1) return null;
  const nextOp = operators[0]!;
  const candidates: Array<{ path: string; find: string; replace: string }> = [];
  for (const file of files) {
    if (/expected/i.test(file.contents)) continue;
    for (const match of file.contents.matchAll(/(?:return\s+|(?:=>\s*))([A-Za-z_][\w]*)\s*([+\-*/])\s*([A-Za-z_][\w]*)/g)) {
      const left = match[1] ?? "";
      const op = match[2] ?? "";
      const right = match[3] ?? "";
      const find = `${left} ${op} ${right}`;
      if (!left || op === nextOp || file.contents.split(find).length !== 2) continue;
      candidates.push({ path: file.path, find, replace: `${left} ${nextOp} ${right}` });
    }
  }
  return candidates.length === 1 ? candidates[0]! : null;
}
