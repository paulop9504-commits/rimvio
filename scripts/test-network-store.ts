import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BPS_TOTAL, formatMinor, splitMinor } from "../lib/action-platform/action-network/money";
import { NETWORK_TABLES, colInfo, snake } from "../lib/action-platform/action-network/schema";
import { SqlNetworkStore } from "../lib/action-platform/action-network/sql-store";
import { FileNetworkStore, type NetworkStore } from "../lib/action-platform/action-network/store";
import { openPgliteWithMigration, tempPlatformRoot } from "./network-test-support";

const now = new Date().toISOString();

function creatorRow(id: string, userId: string) {
  return {
    id,
    userId,
    kind: "DEVELOPER",
    displayName: "Dev",
    bio: "",
    links: [],
    status: "active",
    tosVersion: "2026-12",
    tosAcceptedAt: now,
    tosHash: "h",
    taxCountry: null,
    taxStatus: "unknown",
    createdAt: now,
    updatedAt: now,
  };
}

function ledgerRow(id: string, journalId: string, seq: number, account: string, amountMinor: number, key: string) {
  return {
    id,
    journalId,
    seq,
    account,
    amountMinor,
    currency: "KRW",
    kind: "capture",
    mode: "simulated",
    chargeId: null,
    usageId: null,
    creatorId: "cr_a",
    actionId: "act",
    refEntryId: null,
    period: "2026-12",
    idempotencyKey: key,
    meta: {},
    createdAt: now,
  };
}

function priceRow(id: string, version: number, amount = 1000) {
  return {
    id,
    actionId: "act",
    creatorId: "cr_a",
    priceVersion: version,
    currency: "KRW",
    unit: "per_execution",
    amountMinor: amount,
    minMinor: 0,
    maxMinor: 5000,
    effectiveFrom: now,
    supersedesId: null,
    createdAt: now,
  };
}

async function parity(store: NetworkStore, label: string): Promise<void> {
  // insert / get / unique idempotency
  const first = await store.insert("creators", creatorRow("cr_a", "u1"));
  assert.equal(first.inserted, true, label);
  const dup = await store.insert("creators", creatorRow("cr_other", "u1"));
  assert.equal(dup.inserted, false, `${label}: unique user_id returns existing`);
  assert.equal(dup.row.id, "cr_a");
  assert.equal((await store.get("creators", "cr_a"))?.displayName, "Dev");
  assert.equal(await store.get("creators", "nope"), null);

  // update works on mutable tables, keeps others intact
  const updated = await store.update("creators", "cr_a", { displayName: "Dev 2", updatedAt: new Date().toISOString() });
  assert.equal(updated.displayName, "Dev 2");
  assert.equal(updated.kind, "DEVELOPER");

  // validation: unknown column / wrong type / missing required
  await assert.rejects(() => store.insert("creators", { ...creatorRow("cr_b", "u2"), nope: 1 }), /unknown column/);
  await assert.rejects(() => store.insert("creators", { ...creatorRow("cr_b", "u2"), displayName: 5 }), /must be text/);
  await assert.rejects(() => store.insert("creators", { ...creatorRow("cr_b", "u2"), displayName: undefined }), /required/);
  await assert.rejects(() => store.insert("pricePlans", priceRow("pp1", 1, 1.5)), /must be int/);

  // append-only: insert ok, update rejected, and ordering/filtering works
  await store.insert("pricePlans", priceRow("pp1", 1));
  await store.insert("pricePlans", priceRow("pp2", 2, 2000));
  await assert.rejects(() => store.update("pricePlans", "pp1", { amountMinor: 1 }), /append-only/);
  const prices = await store.find("pricePlans", { actionId: "act" }, { orderBy: "priceVersion", desc: true });
  assert.deepEqual(
    prices.map((row) => row.id),
    ["pp2", "pp1"],
  );
  const samePrice = await store.insert("pricePlans", priceRow("pp3", 2, 9));
  assert.equal(samePrice.inserted, false, `${label}: (action, price_version) unique`);

  // transaction: success commits, error rolls back
  await store.transaction(async (tx) => {
    await tx.insert("pricePlans", priceRow("pp4", 4));
  });
  assert.ok(await store.get("pricePlans", "pp4"));
  await assert.rejects(
    () =>
      store.transaction(async (tx) => {
        await tx.insert("pricePlans", priceRow("pp5", 5));
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(await store.get("pricePlans", "pp5"), null, `${label}: rolled back`);

  // nested transaction call inside a transaction joins it
  await store.transaction(async (tx) => {
    await tx.transaction(async (inner) => {
      await inner.insert("pricePlans", priceRow("pp6", 6));
    });
  });
  assert.ok(await store.get("pricePlans", "pp6"));

  // ledger idempotency key
  const l1 = await store.transaction(async (tx) => {
    const a = await tx.insert("ledger", ledgerRow("le1", "j1", 0, "clearing", 100, "k1"));
    await tx.insert("ledger", ledgerRow("le2", "j1", 1, "sales", -100, "k2"));
    return a;
  });
  assert.equal(l1.inserted, true);
  const replay = await store.insert("ledger", ledgerRow("le9", "j9", 0, "clearing", 100, "k1"));
  assert.equal(replay.inserted, false, `${label}: ledger idempotency key`);
  await assert.rejects(() => store.update("ledger", "le1", { amountMinor: 1 }), /append-only/);
}

async function main(): Promise<void> {
  // ---- money ----
  assert.deepEqual(splitMinor(100, [{ id: "creator", bps: 7000 }, { id: "platform", bps: 3000 }]), { creator: 70, platform: 30 });
  const odd = splitMinor(101, [{ id: "creator", bps: 7000 }, { id: "platform", bps: 3000 }]);
  assert.equal(odd.creator + odd.platform, 101, "no minor unit created or lost");
  assert.deepEqual(odd, { creator: 71, platform: 30 }, "remainder goes to the largest fractional share");
  const three = splitMinor(100, [{ id: "a", bps: 3333 }, { id: "b", bps: 3333 }, { id: "c", bps: 3334 }]);
  assert.equal(three.a + three.b + three.c, 100);
  assert.equal(splitMinor(0, [{ id: "a", bps: BPS_TOTAL }]).a, 0);
  assert.throws(() => splitMinor(100, [{ id: "a", bps: 5000 }]), /sum to 10000/);
  assert.throws(() => splitMinor(-1, [{ id: "a", bps: BPS_TOTAL }]), /negative/);
  assert.throws(() => splitMinor(1.5, [{ id: "a", bps: BPS_TOTAL }]), /integer/);
  assert.equal(formatMinor(1234, "KRW"), "1,234 KRW");
  assert.equal(formatMinor(1234, "USD"), "12.34 USD");
  for (let total = 0; total < 500; total += 7) {
    const parts = splitMinor(total, [{ id: "c", bps: 6500 }, { id: "p", bps: 3500 }]);
    assert.equal(parts.c + parts.p, total);
  }

  // ---- file store ----
  const root = await tempPlatformRoot("rimvio-network-store-");
  await parity(new FileNetworkStore(path.join(root, "network")), "file");
  const jsonl = await readFile(path.join(root, "network", "network_ledger.jsonl"), "utf8");
  assert.equal(jsonl.trim().split("\n").length, 2, "append-only table is JSONL, one line per entry");

  // ---- sql store (PGlite) ----
  const pg = await openPgliteWithMigration();
  if (pg) {
    try {
      await parity(new SqlNetworkStore(pg.sql), "sql");

      // spec and migration agree column-for-column
      for (const spec of Object.values(NETWORK_TABLES)) {
        const result = await pg.db.query(
          "select column_name, is_nullable, data_type from information_schema.columns where table_schema='public' and table_name=$1",
          [spec.name],
        );
        const have = new Map(result.rows.map((r) => [String(r.column_name), r]));
        assert.equal(have.size, Object.keys(spec.cols).length, `${spec.name}: column count`);
        for (const [key, colSpec] of Object.entries(spec.cols)) {
          const column = have.get(snake(key));
          assert.ok(column, `${spec.name}.${snake(key)} exists`);
          assert.equal(column.is_nullable === "YES", colInfo(colSpec).nullable || false, `${spec.name}.${key} nullability`);
        }
      }

      // append-only is enforced by the database itself, not just the store
      await assert.rejects(() => pg.db.query("update public.network_price_plans set amount_minor = 1 where id = 'pp1'"), /append-only/);
      await assert.rejects(() => pg.db.query("delete from public.network_ledger where id = 'le1'"), /append-only/);
      await assert.rejects(() => pg.db.query("truncate public.network_audit_log"), /append-only/);

      // an unbalanced journal cannot commit
      const sql = new SqlNetworkStore(pg.sql);
      await assert.rejects(
        () =>
          sql.transaction(async (tx) => {
            await tx.insert("ledger", ledgerRow("lx1", "jx", 0, "clearing", 100, "kx1"));
          }),
        /not balanced/,
      );
      assert.equal(await sql.get("ledger", "lx1"), null);

      // money / state invariants live in the schema too
      await assert.rejects(() => sql.insert("pricePlans", { ...priceRow("pbad", 9), amountMinor: 9000 }), /check/i);
      await assert.rejects(
        () =>
          sql.insert("payouts", {
            id: "po1",
            creatorId: "cr_a",
            currency: "KRW",
            mode: "simulated",
            status: "PAID",
            amountMinor: 10,
            thresholdMinor: 0,
            requestedBy: "u1",
            approvedBy: null,
            providerRef: "fake",
            failureReason: null,
            holdReason: null,
            statement: {},
            idempotencyKey: "po-k",
            createdAt: now,
            updatedAt: now,
          }),
        /check/i,
      );
      await assert.rejects(
        () =>
          sql.insert("splitPolicies", {
            id: "sp1",
            scope: "global",
            scopeId: "*",
            version: 1,
            creatorBps: 8000,
            platformBps: 1000,
            effectiveFrom: now,
            createdBy: "op",
            createdAt: now,
          }),
        /check/i,
      );
    } finally {
      await pg.close();
    }
  }

  console.log("network store ok - money split, file store, " + (pg ? "PGlite SQL store + migration 086" : "SQL store SKIPPED"));
}

void main();
