import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { queryFacts } from "../lib/data-pool/access";
import { seedSamsungElectronicsDemo } from "../lib/data-pool/seed";
import { listObservations, getSource } from "../lib/data-pool/store";
import { resolveIndependentRoot, verifyObservationCluster } from "../lib/data-pool/verify";
import { runProductAgent } from "../lib/action-platform/agent";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-data-pool-"));
  process.env.DATA_POOL_ROOT = root;

  try {
    const seeded = await seedSamsungElectronicsDemo();
    assert.equal(seeded.validationStatus, "verified");
    assert.ok(seeded.revenueFactId);

    const roots = new Set<string>();
    for (const obs of await listObservations({
      entityId: "KRX:005930",
      metricId: "revenue",
      period: "2026-Q3",
    })) {
      roots.add(await resolveIndependentRoot(obs.sourceId));
    }
    // official + creator_b independent; provider_a & creator_a cite official
    assert.equal(roots.size, 2);
    assert.ok(roots.has("src_dart_official"));
    assert.ok(roots.has("src_creator_b"));

    const provider = await getSource("src_provider_a");
    assert.equal(provider?.citesSourceId, "src_dart_official");

    const facts = await queryFacts({
      entityName: "삼성전자",
      metricIds: ["revenue", "operating_income", "operating_margin"],
      period: "2026-Q3",
      requireVerified: true,
    });
    assert.equal(facts.facts.length, 2);
    const revenue = facts.facts.find((fact) => fact.metricId === "revenue");
    assert.equal(revenue?.value, 100_000_000_000_000);
    assert.equal(revenue?.verification, "verified");
    assert.ok(facts.derived.some((row) => row.metricId === "operating_margin"));
    assert.equal(facts.missing.length, 0);

    // Unverified path must not invent
    const denied = await queryFacts({ entityName: "삼성전자", requireVerified: false });
    assert.equal(denied.facts.length, 0);

    // Majority must not override: re-verify cluster still adopts official 100조
    const cluster = await listObservations({
      entityId: "KRX:005930",
      metricId: "revenue",
      period: "2026-Q3",
    });
    const again = await verifyObservationCluster(cluster);
    assert.equal(again.validation.status, "verified");
    assert.match(again.validation.reason, /official|excluded conflicting/i);
    assert.equal(again.issued?.value, 100_000_000_000_000);

    const agent = await runProductAgent("삼성전자 재무상태를 분석해줘");
    assert.equal(agent.status, "succeeded", agent.message);
    assert.ok(agent.dataPool);
    assert.ok(agent.dataPool!.facts.some((fact) => fact.metricId === "revenue"));
    assert.ok(agent.phases.some((phase) => phase.id === "data_pool" && phase.status === "done"));
    assert.match(agent.message, /Data Pool verified facts|revenue=/);

    console.log("test-data-pool: ok");
    console.log(
      JSON.stringify(
        {
          independentRoots: [...roots],
          revenue: revenue?.value,
          derivedMargin: facts.derived[0]?.value,
          agentDataPoolFacts: agent.dataPool!.facts.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.DATA_POOL_ROOT;
  }
}

void main();
