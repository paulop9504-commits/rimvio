/**
 * RLS / privilege check of migration 086 on PGlite (real Postgres engine, NOT a Supabase project; auth.uid() and the
 * anon/authenticated/service_role roles are stubbed in network-test-support). Rows are produced through the real
 * Phase 14 code path (SqlNetworkStore), then read back as different signed-in users.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { approveRun } from "../lib/action-platform/action-network/attribution";
import { SimulatedPaymentProvider, setPaymentProvider } from "../lib/action-platform/action-network/billing";
import { CREATOR_TERMS_HASH, CREATOR_TERMS_VERSION, registerCreator } from "../lib/action-platform/action-network/creator";
import { fileDispute } from "../lib/action-platform/action-network/disputes";
import { acceptLicense, getLicense } from "../lib/action-platform/action-network/licensing";
import { executeNetworkAction } from "../lib/action-platform/action-network/network-execute";
import { SqlNetworkStore } from "../lib/action-platform/action-network/sql-store";
import { getExecutableAction } from "../lib/action-platform/registry";
import { setSplitPolicy } from "../lib/action-platform/action-network/revenue";
import { actorOf, openPgliteWithMigration, publishNetworkAction, tempPlatformRoot } from "./network-test-support";

const terms = { acceptedTermsVersion: CREATOR_TERMS_VERSION, acceptedTermsHash: CREATOR_TERMS_HASH };

async function main(): Promise<void> {
  await tempPlatformRoot("rimvio-network-rls-");
  const pg = await openPgliteWithMigration();
  if (!pg) {
    console.log("network rls SKIPPED - PGlite not installed (this is a skip, not a pass)");
    return;
  }
  try {
    const store = new SqlNetworkStore(pg.sql);
    const [aId, bId, cId, opId, reviewerId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const [alice, bob, consumer] = [actorOf(aId), actorOf(bId), actorOf(cId)];
    const operator = actorOf(opId, "operator");
    const reviewer = actorOf(reviewerId, "reviewer");
    setPaymentProvider(new SimulatedPaymentProvider());
    const aC = await registerCreator(store, alice, { kind: "EXPERT", displayName: "Alice", ...terms });
    const bC = await registerCreator(store, bob, { kind: "DEVELOPER", displayName: "Bob", ...terms });
    await setSplitPolicy(store, operator, { scope: "global", creatorBps: 7000 });
    await publishNetworkAction(store, alice, reviewer, { id: "rls.paid", priceMinor: 5000 });
    await publishNetworkAction(store, bob, reviewer, { id: "rls.free" });
    await acceptLicense(store, consumer, (await getLicense(store, "rls.paid", "1.0.0"))!.id);
    const { approval } = await approveRun(store, consumer, { actionId: "rls.paid" });
    const manifest = (await getExecutableAction("rls.paid"))!;
    const run = await executeNetworkAction({
      store,
      userId: cId,
      manifest,
      input: {},
      clientKey: "r1",
      approvalId: approval.id,
      policy: { failure: "never_bill_failed", billFixtureData: true },
    });
    assert.equal(run.outcome, "executed");
    if (run.outcome !== "executed") return;
    await fileDispute(store, consumer, { type: "WRONG_BILLING", usageId: run.usage.id, description: "RLS fixture dispute against billing" });
    // seed a draft-only publication for Bob so we can check that drafts stay private to their creator
    const { submitPublication } = await import("../lib/action-platform/action-network/publishing");
    const { fixtureManifest } = await import("./network-test-support");
    await submitPublication(store, bob, { manifest: await fixtureManifest({ id: "rls.bob.draft" }) });

    async function asUser<T>(userId: string | null, role: "authenticated" | "anon", fn: () => Promise<T>): Promise<T> {
      await pg!.db.exec(`select set_config('request.jwt.claim.sub', '${userId ?? ""}', false); set role ${role};`);
      try {
        return await fn();
      } finally {
        await pg!.db.exec("reset role;");
      }
    }
    const count = async (table: string, where = "true") => Number((await pg!.db.query(`select count(*)::int as n from public.${table} where ${where}`)).rows[0]!.n);
    const denied = async (sql: string) => {
      await assert.rejects(() => pg!.db.query(sql), /permission denied|row-level security|violates/i, sql);
    };

    await asUser(aId, "authenticated", async () => {
      assert.equal(await count("network_creators"), 1, "Alice sees only her creator row");
      assert.equal(await count("network_publications", `creator_id = '${bC.id}'`), 0, "no foreign publications");
      assert.ok((await count("network_publications")) >= 1);
      assert.equal(await count("network_usage_events"), 0, "creators never read consumer usage rows");
      assert.equal(await count("network_charges"), 0, "creators never read consumer charges");
      assert.ok((await count("network_ledger", `creator_id = '${aC.id}'`)) > 0, "Alice reads her own ledger");
      assert.equal(await count("network_ledger", `creator_id = '${bC.id}'`), 0, "not Bob's");
      assert.equal(await count("network_disputes"), 1, "creator sees disputes about their Action");
      assert.equal(await count("network_license_consents"), 0, "consent rows belong to the consenting user");
      assert.ok((await count("network_split_policies")) >= 1, "split terms are readable");
      await denied("select count(*) from public.network_audit_log");
      await denied("select count(*) from public.network_webhook_events");
      await denied(`insert into public.network_ledger (id) values ('forged')`);
      await denied(`update public.network_payouts set status = 'PAID'`);
      await denied(`delete from public.network_usage_events`);
      await denied(`update public.network_creators set status = 'active'`);
    });

    await asUser(bId, "authenticated", async () => {
      assert.equal(await count("network_creators"), 1);
      assert.equal(await count("network_ledger"), 0, "Bob has no earnings and cannot see Alice's");
      assert.equal(await count("network_disputes"), 0, "dispute concerns Alice's Action only");
      assert.equal(await count("network_publications", `creator_id = '${aC.id}'`), 0);
      assert.equal(await count("network_publications", `action_id = 'rls.bob.draft'`), 1, "Bob sees his own draft");
    });

    await asUser(cId, "authenticated", async () => {
      assert.equal(await count("network_usage_events"), 1, "consumer sees their own usage");
      assert.equal(await count("network_charges"), 1);
      assert.equal(await count("network_run_approvals"), 1);
      assert.equal(await count("network_license_consents"), 1);
      assert.equal(await count("network_ledger"), 0, "consumers never read the ledger");
      assert.equal(await count("network_disputes"), 1, "filer sees their dispute");
      assert.equal(await count("network_creators"), 0);
      assert.equal(await count("network_publications"), 0, "drafts and review rows are not readable by consumers");
      assert.ok((await count("network_public_listings")) >= 2, "published Actions are listed via the safe view");
    });

    await asUser(cId, "authenticated", async () => {
      const columns = Object.keys((await pg!.db.query("select * from public.network_public_listings limit 1")).rows[0] ?? {});
      for (const forbidden of ["manifest", "review_note", "verification", "checklist"]) assert.ok(!columns.includes(forbidden), `listing view must not expose ${forbidden}`);
    });

    await asUser(null, "anon", async () => {
      await denied("select count(*) from public.network_publications");
      await denied("select count(*) from public.network_public_listings");
      await denied("select count(*) from public.network_ledger");
    });

    // Append-only + balance are enforced even for the table owner (the service path), not just by RLS
    await assert.rejects(() => pg.db.query("update public.network_ledger set amount_minor = 1"), /append-only/);
    await assert.rejects(() => pg.db.query("delete from public.network_usage_events"), /append-only/);
    await assert.rejects(() => pg.db.query("update public.network_price_plans set amount_minor = 1"), /append-only/);

    console.log("network rls ok - PGlite (real Postgres engine, NOT Supabase): RLS, grants, append-only and listing view verified");
  } finally {
    await pg.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
