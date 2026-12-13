import { createHash } from "node:crypto";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import type { ColumnInference, DataGridRow } from "@/lib/data-pool/workspace/types";

const MAX_ROWS_STORE = 50_000;

function inferType(samples: string[]): ColumnInference["inferredType"] {
  if (samples.every((value) => value === "")) return "unknown";
  const nums = samples.filter((v) => v !== "" && !Number.isNaN(Number(v)));
  if (nums.length >= Math.max(1, samples.length * 0.8)) return "number";
  const dates = samples.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(v));
  if (dates.length >= Math.max(1, samples.length * 0.8)) return "date";
  return "string";
}

/** Minimal RFC-style CSV parse (quotes, commas). */
export function parseCsvText(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((line) => line.length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else inQuotes = !inQuotes;
        continue;
      }
      if (ch === "," && !inQuotes) {
        out.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    out.push(current.trim());
    return out;
  };

  const headers = parseLine(lines[0]!);
  const rows = lines.slice(1).map(parseLine);
  return { headers, rows };
}

export function buildColumnStats(headers: string[], rows: string[][]): ColumnInference[] {
  return headers.map((name, columnIndex) => {
    const values = rows.map((row) => row[columnIndex] ?? "");
    const nonEmpty = values.filter((v) => v !== "");
    const nullCount = values.length - nonEmpty.length;
    const seen = new Set<string>();
    let duplicateCount = 0;
    for (const value of nonEmpty) {
      if (seen.has(value)) duplicateCount++;
      else seen.add(value);
    }
    return {
      name,
      inferredType: inferType(nonEmpty.slice(0, 50)),
      nullCount,
      duplicateCount,
    };
  });
}

export function rowsToObjects(headers: string[], rows: string[][]): DataGridRow[] {
  return rows.map((row) => {
    const obj: DataGridRow = {};
    headers.forEach((header, index) => {
      const raw = row[index] ?? "";
      if (raw === "") {
        obj[header] = null;
        return;
      }
      const asNum = Number(raw);
      obj[header] = Number.isFinite(asNum) && raw.trim() !== "" ? asNum : raw;
    });
    return obj;
  });
}

export async function persistParsedRows(
  dataPath: string,
  objects: DataGridRow[],
): Promise<{ rowCount: number; sha256: string }> {
  const bounded = objects.slice(0, MAX_ROWS_STORE);
  const json = JSON.stringify(bounded);
  const sha256 = createHash("sha256").update(json).digest("hex");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(path.dirname(dataPath), { recursive: true });
  await writeFile(dataPath, json, "utf8");
  return { rowCount: bounded.length, sha256 };
}