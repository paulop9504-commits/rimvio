/**
 * Shared helpers for the Phase 14 tests. PGlite is a real Postgres engine compiled to WASM, but it is NOT
 * a Supabase project: auth.uid() and the anon / authenticated / service_role roles are stubbed here.
 */
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SqlExecutor } from "../lib/action-platform/action-network/sql-store";

const FALLBACK_PGLITE_DIRS = [process.env.RIMVIO_PGLITE_DIR, "D:/dev-cache/Temp/pglite-check"].filter(
  (value): value is string => Boolean(value),
);

type PgliteLike = {
  exec(sql: string): Promise<unknown>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  transaction<T>(fn: (tx: { query: PgliteLike["query"] }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

async function importPglite(): Promise<{ PGlite: new () => PgliteLike } | null> {
  const attempts: Array<() => Promise<{ PGlite: new () => PgliteLike }>> = [
    async () => (await import("@electric-sql/pglite" as string)) as { PGlite: new () => PgliteLike },
  ];
  for (const dir of FALLBACK_PGLITE_DIRS) {
    if (!existsSync(path.join(dir, "node_modules", "@electric-sql", "pglite"))) continue;
    attempts.push(async () => createRequire(path.join(dir, "index.js"))("@electric-sql/pglite") as { PGlite: new () => PgliteLike });
  }
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch {
      /* try the next location */
    }
  }
  return null;
}

export function executorFor(db: PgliteLike): SqlExecutor {
  const wrap = (query: PgliteLike["query"]): SqlExecutor => ({
    query: (sql, params) => query(sql, params),
    transaction: () => {
      throw new Error("nested transactions are not supported by this test executor");
    },
  });
  return {
    query: (sql, params) => db.query(sql, params),
    transaction: <T>(fn: (tx: SqlExecutor) => Promise<T>) => db.transaction((tx) => fn(wrap(tx.query.bind(tx)))),
  };
}

export type PgliteHandle = { db: PgliteLike; sql: SqlExecutor; close: () => Promise<void> };

/**
 * Returns null (and prints a loud notice) when PGlite is not installed. RIMVIO_REQUIRE_PGLITE=1 makes that a failure.
 */
export async function openPgliteWithMigration(): Promise<PgliteHandle | null> {
  const mod = await importPglite();
  if (!mod) {
    const message = "PGlite is not installed: SQL-store / RLS checks were SKIPPED (not passed)";
    if (process.env.RIMVIO_REQUIRE_PGLITE === "1") throw new Error(message);
    console.log(`!! ${message}`);
    return null;
  }
  const db = new mod.PGlite();
  await db.exec(`
    create schema if not exists auth;
    do $$ begin
      create role anon nologin;
    exception when duplicate_object then null; end $$;
    do $$ begin
      create role authenticated nologin;
    exception when duplicate_object then null; end $$;
    do $$ begin
      create role service_role nologin bypassrls;
    exception when duplicate_object then null; end $$;
    create or replace function auth.uid() returns uuid language sql stable as
      $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
  `);
  const migration = await readFile(path.join(process.cwd(), "supabase", "migrations", "086_action_network_economy.sql"), "utf8");
  await db.exec(migration);
  await db.exec("grant all on all tables in schema public to service_role");
  return { db, sql: executorFor(db), close: () => db.close() };
}

export async function tempPlatformRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  process.env.ACTION_PLATFORM_ROOT = root;
  return root;
}

/* ---------- Phase 14 fixtures (real runtime, fixture data) ---------- */
import { ensureDir, platformRoot, writeJson } from "../lib/action-platform/store";
import type { NetworkActor, NetworkRole } from "../lib/action-platform/action-network/types";

export function actorOf(userId: string, ...roles: NetworkRole[]): NetworkActor {
  return { userId, roles: ["user", ...roles] };
}

export async function fixtureManifest(input: {
  id: string;
  version?: string;
  name?: string;
  tags?: string[];
  /** minRows above the fixture's 2 rows makes real verification fail. */
  failVerification?: boolean;
  destructive?: boolean;
  description?: string;
}): Promise<Record<string, unknown>> {
  const fixtureId = `studio-result-net-${input.id.replace(/\./g, "-")}`;
  const name = input.name ?? input.id;
  await ensureDir(path.join(platformRoot(), "fixtures"));
  await writeJson(path.join(platformRoot(), "fixtures", `${fixtureId}.json`), {
    title: name,
    columns: ["항목", "값"],
    rows: [["a", "1"], ["b", "2"]],
  });
  return {
    id: input.id,
    name,
    version: input.version ?? "1.0.0",
    description: input.description ?? `${name} - network fixture Action that writes a small table`,
    category: "network",
    intent: "network_demo",
    role: "create",
    tags: input.tags ?? ["network"],
    inputSchema: { type: "object", properties: { note: { type: "string" } }, required: [] },
    outputSchema: {
      type: "object",
      properties: { fileName: { type: "string" }, rowCount: { type: "number" }, dataMode: { type: "string" } },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["fixture available"],
    steps: [
      { id: "table", type: "emit_table", fixtureId, title: name },
      { id: "file", type: "write_xlsx", from: "table", filename: `${input.id}.xlsx` },
    ],
    effects: ["write fixture"],
    permissions: [
      {
        id: "local-file",
        label: "result file",
        scope: "workspace-artifact",
        risk: input.destructive ? "critical" : "low",
        destructive: input.destructive ?? false,
      },
    ],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] },
    dependencies: [],
    metadata: {
      creatorId: "will-be-stamped",
      dataMode: "fixture",
      fixtureReason: "network test fixture",
      testInput: {},
      minRows: input.failVerification ? 99 : 1,
    },
  };
}

/* ---------- full publish flow helper ---------- */
import { defineLicense } from "../lib/action-platform/action-network/licensing";
import { setPrice } from "../lib/action-platform/action-network/pricing";
import {
  publishPublication,
  reviewPublication,
  submitPublication,
  validatePublication,
  verifyPublication,
} from "../lib/action-platform/action-network/publishing";
import type { NetworkStore } from "../lib/action-platform/action-network/store";
import type { PublicationRecord } from "../lib/action-platform/action-network/types";

export const TEST_LICENSE_TERMS = "Per-run license for tests. Output may be used commercially. No resale of the Action itself.";

/** Drives a real Action through submit -> license -> price -> validate -> verify -> review -> publish. */
export async function publishNetworkAction(
  store: NetworkStore,
  creator: NetworkActor,
  reviewer: NetworkActor,
  input: { id: string; version?: string; priceMinor?: number; minMinor?: number; maxMinor?: number; currency?: string; licenseKind?: "FREE" | "PAID_PER_EXECUTION" | "PRIVATE"; allowedUserIds?: string[]; tags?: string[] },
): Promise<PublicationRecord> {
  const version = input.version ?? "1.0.0";
  const manifest = await fixtureManifest({ id: input.id, version, tags: input.tags });
  const draft = await submitPublication(store, creator, { manifest });
  const paid = (input.priceMinor ?? 0) > 0;
  await defineLicense(store, creator, {
    actionId: input.id,
    version,
    kind: input.licenseKind ?? (paid ? "PAID_PER_EXECUTION" : "FREE"),
    commercialUse: paid,
    termsText: TEST_LICENSE_TERMS,
    allowedUserIds: input.allowedUserIds ?? [],
  });
  if (paid) {
    await setPrice(store, creator, {
      actionId: input.id,
      currency: input.currency ?? "KRW",
      unit: "per_execution",
      amountMinor: input.priceMinor!,
      minMinor: input.minMinor,
      maxMinor: input.maxMinor,
    });
  }
  await validatePublication(store, creator, draft.id);
  await verifyPublication(store, creator, draft.id);
  await reviewPublication(store, reviewer, draft.id, { decision: "approve", note: "test approval" });
  return publishPublication(store, creator, draft.id);
}

/** Removes the fixture file so the next real execution fails inside the runtime (not an injected mock). */
export async function breakFixture(id: string): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  const fixtureId = `studio-result-net-${id.replace(/\./g, "-")}`;
  await unlink(path.join(platformRoot(), "fixtures", `${fixtureId}.json`));
}
