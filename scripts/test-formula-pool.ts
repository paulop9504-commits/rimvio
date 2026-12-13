import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { seedSamsungElectronicsDemo } from "../lib/data-pool/seed";
import { ingestObservation } from "../lib/data-pool/ingest";
import { listObservations, putMetric, putSource } from "../lib/data-pool/store";
import { verifyObservationCluster } from "../lib/data-pool/verify";
import { evaluateAst } from "../lib/formula-pool/evaluate-ast";
import { evaluateFormula } from "../lib/formula-pool/evaluate";
import { listBuiltinFormulas, syncFormulaPassports } from "../lib/formula-pool";
import { listResources, seedMvpResourceCatalog } from "../lib/resource-pools";
import { runProductAgent } from "../lib/action-platform/agent";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-formula-"));
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");

  try {
    assert.equal(evaluateAst({ op: "div", left: { op: "const", value: 10 }, right: { op: "const", value: 2 } }, {}), 5);
    assert.throws(() => evaluateAst({ op: "div", left: { op: "const", value: 1 }, right: { op: "const", value: 0 } }, {}));

    const formulas = listBuiltinFormulas();
    assert.ok(formulas.some((row) => row.id === "finance.operating-margin"));
    assert.ok(formulas.some((row) => row.id === "finance.per"));

    await syncFormulaPassports();
    await seedMvpResourceCatalog();
    const catalog = await listResources("formula");
    assert.ok(catalog.length >= 4);
    assert.ok(catalog.every((row) => row.pool === "formula"));

    const seeded = await seedSamsungElectronicsDemo();
    assert.ok(seeded.revenueFactId);

    const margin = await evaluateFormula({
      formulaId: "finance.operating-margin",
      version: "1.0.0",
      entityId: "KRX:005930",
      period: "2026-Q3",
    });
    assert.equal(margin.value, 0.1);
    assert.equal(margin.outputMetricId, "operating_margin");
    assert.ok(margin.derivedFactId);
    assert.equal(margin.inputVersions.length, 2);

    // PER requires point-in-time price + period EPS
    const now = new Date().toISOString();
    await putMetric({
      id: "price",
      name: "Price",
      description: "Share price",
      unit: "KRW",
      valueKind: "point_in_time",
      createdAt: now,
    });
    await putMetric({
      id: "eps",
      name: "EPS",
      description: "Earnings per share",
      unit: "KRW",
      valueKind: "period_fixed",
      createdAt: now,
    });
    await putSource({
      id: "src_dart_official",
      name: "Official Filing (demo)",
      kind: "official_filing",
      citesSourceId: null,
      trustTier: "primary",
      createdAt: now,
    });
    await ingestObservation({
      sourceId: "src_dart_official",
      entityId: "KRX:005930",
      metricId: "price",
      value: 70_000,
      unit: "KRW",
      period: null,
      effectiveAt: "2026-10-11T00:00:00.000Z",
      publishedAt: "2026-10-11T00:00:00.000Z",
      rawPayload: { price: 70000 },
    });
    await ingestObservation({
      sourceId: "src_dart_official",
      entityId: "KRX:005930",
      metricId: "eps",
      value: 5_000,
      unit: "KRW",
      period: "2026-Q3",
      publishedAt: "2026-10-10T00:00:00.000Z",
      rawPayload: { eps: 5000 },
    });
    await verifyObservationCluster(await listObservations({ entityId: "KRX:005930", metricId: "price", period: null }));
    await verifyObservationCluster(
      await listObservations({ entityId: "KRX:005930", metricId: "eps", period: "2026-Q3" }),
    );

    const per = await evaluateFormula({
      formulaId: "finance.per",
      version: "1.0.0",
      entityId: "KRX:005930",
      period: "2026-Q3",
      asOf: "2026-10-11T00:00:00.000Z",
    });
    assert.equal(per.value, 14);

    await assert.rejects(
      () =>
        evaluateFormula({
          formulaId: "finance.per",
          version: "1.0.0",
          entityId: "KRX:005930",
          period: "2026-Q3",
          persist: false,
        }),
    );

    const agent = await runProductAgent("삼성전자 재무상태를 분석해줘");
    assert.equal(agent.status, "succeeded", agent.message);
    assert.ok(agent.phases.some((phase) => phase.id === "formula_pool" && phase.status === "done"));
    assert.ok(agent.dataPool?.derived.some((row) => row.metricId === "operating_margin"));

    console.log("test-formula-pool: ok");
    console.log(
      JSON.stringify(
        {
          margin: margin.value,
          per: per.value,
          formulaCatalog: catalog.map((row) => `${row.id}@${row.version}`),
          agentFormulaPhase: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.DATA_POOL_ROOT;
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

void main();
