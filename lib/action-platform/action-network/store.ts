import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { platformRoot } from "@/lib/action-platform/store";
import { NETWORK_TABLES, type Row, type TableName, type TableSpec, validateRow } from "@/lib/action-platform/action-network/schema";

export type FindOptions = { orderBy?: string; desc?: boolean; limit?: number };

/**
 * Narrow persistence port for Phase 14. Two implementations exist:
 *  - FileNetworkStore (offline SSOT, JSON / JSONL under ACTION_PLATFORM_ROOT/network)
 *  - SqlNetworkStore  (Postgres; exercised against PGlite in tests)
 * Both enforce the same row shape and the same append-only rule.
 */
export interface NetworkStore {
  readonly kind: "file" | "sql";
  insert(table: TableName, row: Row): Promise<{ inserted: boolean; row: Row }>;
  get(table: TableName, id: string): Promise<Row | null>;
  update(table: TableName, id: string, patch: Row): Promise<Row>;
  find(table: TableName, where?: Row, options?: FindOptions): Promise<Row[]>;
  transaction<T>(fn: (tx: NetworkStore) => Promise<T>): Promise<T>;
}

export function appendOnlyViolation(table: string): Error {
  return new Error(`${table} is append-only: corrections are new reversing/adjusting rows`);
}

export function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => (row[key] ?? null) === (value ?? null));
}

export function sortRows(rows: Row[], options: FindOptions | undefined, fallbackKey: string): Row[] {
  const key = options?.orderBy ?? fallbackKey;
  const out = [...rows];
  out.sort((a, b) => {
    const av = a[key] as string | number | null | undefined;
    const bv = b[key] as string | number | null | undefined;
    if (av === bv) return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
    if (av === undefined || av === null) return -1;
    if (bv === undefined || bv === null) return 1;
    return av < bv ? -1 : 1;
  });
  if (options?.desc) out.reverse();
  return options?.limit ? out.slice(0, options.limit) : out;
}

/* ------------------------------------------------------------------ */
/* File implementation                                                  */
/* ------------------------------------------------------------------ */

const locks = new Map<string, Promise<unknown>>();

async function withRootLock<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(root) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => mine);
  locks.set(root, tail);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(root) === tail) locks.delete(root);
  }
}

function fileFor(root: string, spec: TableSpec): string {
  return path.join(root, spec.appendOnly ? `${spec.name}.jsonl` : `${spec.name}.json`);
}

async function loadRows(root: string, spec: TableSpec): Promise<Row[]> {
  let raw: string;
  try {
    raw = await readFile(fileFor(root, spec), "utf8");
  } catch {
    return [];
  }
  if (spec.appendOnly) {
    return raw
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as Row);
  }
  return JSON.parse(raw) as Row[];
}

class FileTx implements NetworkStore {
  readonly kind = "file" as const;
  private readonly cache = new Map<TableName, Row[]>();
  private readonly added = new Map<TableName, Row[]>();
  private readonly dirty = new Set<TableName>();

  constructor(private readonly root: string) {}

  private async rows(table: TableName): Promise<Row[]> {
    let rows = this.cache.get(table);
    if (!rows) {
      rows = await loadRows(this.root, NETWORK_TABLES[table]);
      this.cache.set(table, rows);
    }
    return rows;
  }

  async insert(table: TableName, row: Row): Promise<{ inserted: boolean; row: Row }> {
    const spec: TableSpec = NETWORK_TABLES[table];
    validateRow(spec, row);
    const rows = await this.rows(table);
    const existing = rows.find(
      (candidate) =>
        candidate.id === row.id ||
        // Like Postgres, a unique group with a NULL member never conflicts.
        spec.unique.some((group) => group.every((key) => row[key] != null && candidate[key] === row[key])),
    );
    if (existing) return { inserted: false, row: structuredClone(existing) };
    const stored = structuredClone(row);
    for (const key of Object.keys(spec.cols)) if (stored[key] === undefined) stored[key] = null;
    rows.push(stored);
    if (spec.appendOnly) {
      const list = this.added.get(table) ?? [];
      list.push(stored);
      this.added.set(table, list);
    } else {
      this.dirty.add(table);
    }
    return { inserted: true, row: structuredClone(stored) };
  }

  async get(table: TableName, id: string): Promise<Row | null> {
    const row = (await this.rows(table)).find((candidate) => candidate.id === id);
    return row ? structuredClone(row) : null;
  }

  async update(table: TableName, id: string, patch: Row): Promise<Row> {
    const spec: TableSpec = NETWORK_TABLES[table];
    if (spec.appendOnly) throw appendOnlyViolation(spec.name);
    const rows = await this.rows(table);
    const index = rows.findIndex((candidate) => candidate.id === id);
    if (index < 0) throw new Error(`${spec.name}: ${id} not found`);
    if ("id" in patch && patch.id !== id) throw new Error("id is immutable");
    const next = { ...rows[index]!, ...patch };
    validateRow(spec, next);
    rows[index] = next;
    this.dirty.add(table);
    return structuredClone(next);
  }

  async find(table: TableName, where?: Row, options?: FindOptions): Promise<Row[]> {
    const spec: TableSpec = NETWORK_TABLES[table];
    const rows = (await this.rows(table)).filter((row) => matches(row, where));
    return sortRows(rows, options, "createdAt" in spec.cols ? "createdAt" : "id").map((row) => structuredClone(row));
  }

  async transaction<T>(fn: (tx: NetworkStore) => Promise<T>): Promise<T> {
    return fn(this);
  }

  async commit(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const [table, rows] of this.added) {
      const spec: TableSpec = NETWORK_TABLES[table];
      await appendFile(fileFor(this.root, spec), rows.map((row) => `${JSON.stringify(row)}\n`).join(""), "utf8");
    }
    for (const table of this.dirty) {
      const spec: TableSpec = NETWORK_TABLES[table];
      await writeFile(fileFor(this.root, spec), `${JSON.stringify(this.cache.get(table) ?? [], null, 2)}\n`, "utf8");
    }
  }
}

export class FileNetworkStore implements NetworkStore {
  readonly kind = "file" as const;

  constructor(private readonly root: string) {}

  async transaction<T>(fn: (tx: NetworkStore) => Promise<T>): Promise<T> {
    return withRootLock(this.root, async () => {
      const tx = new FileTx(this.root);
      const result = await fn(tx);
      await tx.commit();
      return result;
    });
  }

  insert(table: TableName, row: Row) {
    return this.transaction((tx) => tx.insert(table, row));
  }
  get(table: TableName, id: string) {
    return this.transaction((tx) => tx.get(table, id));
  }
  update(table: TableName, id: string, patch: Row) {
    return this.transaction((tx) => tx.update(table, id, patch));
  }
  find(table: TableName, where?: Row, options?: FindOptions) {
    return this.transaction((tx) => tx.find(table, where, options));
  }
}

/* ------------------------------------------------------------------ */
/* Store selection                                                      */
/* ------------------------------------------------------------------ */

let override: NetworkStore | null = null;
const fileStores = new Map<string, FileNetworkStore>();

export function setNetworkStore(store: NetworkStore | null): void {
  override = store;
}

/**
 * Default is the file store under ACTION_PLATFORM_ROOT/network. A Postgres store is injected with
 * setNetworkStore(); a production SqlExecutor for Supabase is NOT wired yet (see report).
 */
export function networkStore(): NetworkStore {
  if (override) return override;
  const root = path.join(platformRoot(), "network");
  let store = fileStores.get(root);
  if (!store) {
    store = new FileNetworkStore(root);
    fileStores.set(root, store);
  }
  return store;
}
