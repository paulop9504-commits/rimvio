import { inflateRawSync } from "node:zlib";

/** Minimal XLSX (OOXML zip) → first sheet grid. No external deps. */
export type XlsxParseResult = {
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: string[][];
  warnings: string[];
};

function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset < buffer.length - 4) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compMethod = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const comp = buffer.subarray(dataStart, dataStart + compSize);
    let raw = comp;
    if (compMethod === 8) raw = inflateRawSync(comp);
  else if (compMethod === 0) raw = comp;
    entries.set(name.replace(/\\/g, "/"), raw);
    offset = dataStart + compSize;
  }
  return entries;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const parts = xml.split(/<si>/);
  for (const part of parts.slice(1)) {
    const tMatch = part.match(/<t[^>]*>([^<]*)<\/t>/);
    out.push(tMatch ? decodeXml(tMatch[1]!) : "");
  }
  return out;
}

function decodeXml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function colLettersToIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml: string, shared: string[]): { headers: string[]; rows: string[][] } {
  const rowMap = new Map<number, Map<number, string>>();
  const rowRe = /<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let match: RegExpExecArray | null;
  while ((match = rowRe.exec(xml))) {
    const rowNum = Number(match[1]);
    const inner = match[2]!;
    const cellRe = /<c[^>]*r="([A-Z]+)(\d+)"([^>]*)>(?:<v>([^<]*)<\/v>)?/g;
    let cm: RegExpExecArray | null;
    const cols = new Map<number, string>();
    while ((cm = cellRe.exec(inner))) {
      const colIndex = colLettersToIndex(cm[1]!);
      const isShared = cm[3]!.includes('t="s"');
      const raw = cm[4] ?? "";
      const value = isShared ? (shared[Number(raw)] ?? "") : raw;
      cols.set(colIndex, value);
    }
    rowMap.set(rowNum, cols);
  }
  const sortedRows = [...rowMap.keys()].sort((a, b) => a - b);
  if (sortedRows.length === 0) return { headers: [], rows: [] };
  const headerRow = rowMap.get(sortedRows[0]!) ?? new Map();
  const maxCol = Math.max(...headerRow.keys(), 0);
  const headers: string[] = [];
  for (let c = 0; c <= maxCol; c++) headers.push(headerRow.get(c) ?? `col_${c}`);
  const rows: string[][] = [];
  for (const rowNum of sortedRows.slice(1)) {
    const cols = rowMap.get(rowNum) ?? new Map();
    const row: string[] = [];
    for (let c = 0; c <= maxCol; c++) row.push(cols.get(c) ?? "");
    rows.push(row);
  }
  return { headers, rows };
}

function listSheetNames(workbookXml: string): string[] {
  const names: string[] = [];
  const re = /<sheet[^>]*name="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(workbookXml))) names.push(m[1]!);
  return names;
}

export function parseXlsxBuffer(buffer: Buffer, sheetName?: string): XlsxParseResult {
  const warnings: string[] = [];
  const entries = readZipEntries(buffer);
  const workbook = entries.get("xl/workbook.xml")?.toString("utf8") ?? "";
  const sharedXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];
  const sheetNames = listSheetNames(workbook);
  if (sheetNames.length === 0) {
    warnings.push("no sheets found");
    return { sheetNames: [], activeSheet: "", headers: [], rows: [], warnings };
  }
  const activeSheet = sheetName && sheetNames.includes(sheetName) ? sheetName : sheetNames[0]!;
  const sheetIndex = sheetNames.indexOf(activeSheet);
  const sheetPath = `xl/worksheets/sheet${sheetIndex + 1}.xml`;
  const sheetXml = entries.get(sheetPath)?.toString("utf8");
  if (!sheetXml) {
    warnings.push(`missing ${sheetPath}`);
    return { sheetNames, activeSheet, headers: [], rows: [], warnings };
  }
  const { headers, rows } = parseSheet(sheetXml, shared);
  if (headers.length === 0) warnings.push("empty header row");
  return { sheetNames, activeSheet, headers, rows, warnings };
}
