import {
  appendOnlyViolation,
  type FindOptions,
  type NetworkStore,
} from "@/lib/action-platform/action-network/store";
import {
  NETWORK_TABLES,
  type Row,
  type TableName,
  type TableSpec,
  colInfo,
  snake,
  validateRow,
} from "@/lib/action-platform/action-network/schema";

/** Minimal SQL port. PGlite and a node-postgres client both fit behind it. */
export interface SqlExecutor {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unsafe identifier ${name}`);
  return name;
}

function toSqlValue(type: string, value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (type === "json") return JSON.stringify(value);
  return value;
}

function placeholder(type: string, n: number): string {
  return type === "json" ? `$${n}::jsonb` : type === "ts" ? `$${n}::timestamptz` : `$${n}`;
}

function fromSqlRow(spec: TableSpec, raw: Record<string, unknown>): Row {
  const row: Row = {};
  for (const [key, colSpec] of Object.entries(spec.cols)) {
    const value = raw[snake(key)];
    const { type } = colInfo(colSpec);
    if (value === null || value === undefined) row[key] = null;
    else if (type === "ts") row[key] = value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
    else if (type === "int") row[key] = Number(value);
    else if (type === "json") row[key] = typeof value === "string" ? JSON.parse(value) : value;
    else row[key] = value;
  }
  return row;
}

export class SqlNetworkStore implements NetworkStore {
  readonly kind = "sql" as const;

  constructor(
    private readonly db: SqlExecutor,
    private readonly schema = "public",
    private readonly nested = false,
  ) {}

  private qualified(spec: TableSpec): string {
    return `${ident(this.schema)}.${ident(spec.name)}`;
  }

  async insert(table: TableName, row: Row): Promise<{ inserted: boolean; row: Row }> {
    const spec: TableSpec = NETWORK_TABLES[table];
    validateRow(spec, row);
    const keys = Object.keys(spec.cols);
    const params = keys.map((key) => toSqlValue(colInfo(spec.cols[key]!).type, row[key]));
    const values = keys.map((key, i) => placeholder(colInfo(spec.cols[key]!).type, i + 1));
    const sql = `insert into ${this.qualified(spec)} (${keys.map((k) => ident(snake(k))).join(", ")}) values (${values.join(", ")}) on conflict do nothing returning *`;
    const result = await this.db.query(sql, params);
    if (result.rows[0]) return { inserted: true, row: fromSqlRow(spec, result.rows[0]) };

    const clauses = ["id = $1"];
    const lookup: unknown[] = [row.id];
    for (const group of spec.unique) {
      if (group.some((key) => row[key] === null || row[key] === undefined)) continue;
      const parts: string[] = [];
      for (const key of group) {
        lookup.push(row[key]);
        parts.push(`${ident(snake(key))} = ${placeholder(colInfo(spec.cols[key]!).type, lookup.length)}`);
      }
      clauses.push(`(${parts.join(" and ")})`);
    }
    const existing = await this.db.query(`select * from ${this.qualified(spec)} where ${clauses.join(" or ")} limit 1`, lookup);
    if (!existing.rows[0]) throw new Error(`${spec.name}: insert conflicted but no existing row was found`);
    return { inserted: false, row: fromSqlRow(spec, existing.rows[0]) };
  }

  async get(table: TableName, id: string): Promise<Row | null> {
    const spec: TableSpec = NETWORK_TABLES[table];
    const result = await this.db.query(`select * from ${this.qualified(spec)} where id = $1`, [id]);
    return result.rows[0] ? fromSqlRow(spec, result.rows[0]) : null;
  }

  async update(table: TableName, id: string, patch: Row): Promise<Row> {
    const spec: TableSpec = NETWORK_TABLES[table];
    if (spec.appendOnly) throw appendOnlyViolation(spec.name);
    if ("id" in patch && patch.id !== id) throw new Error("id is immutable");
    const keys = Object.keys(patch).filter((key) => key !== "id");
    if (keys.length === 0) {
      const same = await this.get(table, id);
      if (!same) throw new Error(`${spec.name}: ${id} not found`);
      return same;
    }
    const merged = { ...((await this.get(table, id)) ?? {}), ...patch };
    validateRow(spec, merged);
    const sets = keys.map((key, i) => {
      if (!(key in spec.cols)) throw new Error(`${spec.name}: unknown column ${key}`);
      return `${ident(snake(key))} = ${placeholder(colInfo(spec.cols[key]!).type, i + 2)}`;
    });
    const params = [id, ...keys.map((key) => toSqlValue(colInfo(spec.cols[key]!).type, patch[key]))];
    const result = await this.db.query(`update ${this.qualified(spec)} set ${sets.join(", ")} where id = $1 returning *`, params);
    if (!result.rows[0]) throw new Error(`${spec.name}: ${id} not found`);
    return fromSqlRow(spec, result.rows[0]);
  }

  async find(table: TableName, where?: Row, options?: FindOptions): Promise<Row[]> {
    const spec: TableSpec = NETWORK_TABLES[table];
    const params: unknown[] = [];
    const clauses = Object.entries(where ?? {}).map(([key, value]) => {
      if (!(key in spec.cols)) throw new Error(`${spec.name}: unknown column ${key}`);
      if (value === null || value === undefined) return `${ident(snake(key))} is null`;
      params.push(value);
      return `${ident(snake(key))} = ${placeholder(colInfo(spec.cols[key]!).type, params.length)}`;
    });
    const orderKey = options?.orderBy ?? ("createdAt" in spec.cols ? "createdAt" : "id");
    if (!(orderKey in spec.cols)) throw new Error(`${spec.name}: unknown order column ${orderKey}`);
    const sql = `select * from ${this.qualified(spec)}${clauses.length ? ` where ${clauses.join(" and ")}` : ""} order by ${ident(snake(orderKey))} ${options?.desc ? "desc" : "asc"}, id ${options?.desc ? "desc" : "asc"}${options?.limit ? ` limit ${Math.trunc(options.limit)}` : ""}`;
    const result = await this.db.query(sql, params);
    return result.rows.map((raw) => fromSqlRow(spec, raw));
  }

  async transaction<T>(fn: (tx: NetworkStore) => Promise<T>): Promise<T> {
    if (this.nested) return fn(this);
    return this.db.transaction((tx) => fn(new SqlNetworkStore(tx, this.schema, true)));
  }
}
