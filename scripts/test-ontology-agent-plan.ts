import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { putEntity, putMetric } from "../lib/data-pool/store";
import { ingestObservation } from "../lib/data-pool/ingest";
import { verifyObservationCluster } from "../lib/data-pool/verify";
import { listObservations } from "../lib/data-pool/store";
import { resolveOntologyIntent } from "../lib/ontology-pool/agent/resolver";
import { buildOntologyPlan } from "../lib/ontology-pool/agent/planner";
import { executeOntologyPlan } from "../lib/ontology-pool/agent/plan-executor";
import { loadOntologyRegistry } from "../lib/ontology-pool/agent/registry";
import { traverseOntology } from "../lib/ontology-pool/traverse";
import { listBuiltinOntologies } from "../lib/ontology-pool/builtins";
import { tryOntologyAwarePlan } from "../lib/ontology-pool/agent/run";
import { syncFormulaPassports } from "../lib/formula-pool";

async function seedMachineUtilization(ontologyEntityRef: string): Promise<void> {
  const now = new Date().toISOString();
  const { putSource } = await import("../lib/data-pool/store");
  await putSource({
    id: "src_dart_official",
    name: "Official Filing (demo)",
    kind: "official_filing",
    citesSourceId: null,
    trustTier: "primary",
    createdAt: now,
  });
  await putEntity({
    id: ontologyEntityRef,
    name: "설비 A",
    kind: "company",
    aliases: [],
    identifiers: {},
    createdAt: now,
  });
  await putMetric({
    id: "utilization",
    name: "utilization",
    description: "utilization",
    unit: "ratio",
    valueKind: "period_fixed",
    createdAt: now,
  });
  await ingestObservation({
    sourceId: "src_dart_official",
    entityId: ontologyEntityRef,
    metricId: "utilization",
    value: 0.42,
    unit: "ratio",
    period: "2026-Q3",
    publishedAt: now,
    rawPayload: { demo: true },
  });
  const obs = await listObservations({ entityId: ontologyEntityRef, metricId: "utilization" });
  await verifyObservationCluster(obs);
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-oap-"));
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");

  try {
    await syncFormulaPassports();
    const defs = listBuiltinOntologies();
    const def = defs[0]!;

    const resolve = resolveOntologyIntent("A 공장에서 생산 지연이 발생한 원인을 분석하고 납기 지연 가능성을 알려줘", defs);
    assert.ok(resolve);
    assert.ok(resolve!.seedEntityIds.includes("factory"));

    const multi = traverseOntology(def, ["factory"], 4);
    assert.ok(multi.entityIds.includes("machine"));
    assert.ok(multi.entityIds.includes("order"));

    const unknown = resolveOntologyIntent("우주선 공장 생산 지연 원인 분석", defs);
    assert.ok(unknown?.unmatchedTerms.length);

    const plan = buildOntologyPlan("test", def, resolve!);
    const noData = await executeOntologyPlan(plan, def, { utterance: "생산 지연 원인", allowActionExecute: false });
    assert.ok(noData.missing.some((m) => m.includes("no_verified") || m.includes("formula")));
    assert.ok(
      noData.projection.causes.some((line) => /no verified data|relation|missing/i.test(line)),
      "must not invent machine failure",
    );

    await seedMachineUtilization("manufacturing.core:machine");
    const withData = await executeOntologyPlan(plan, def, { utterance: "생산 지연", allowActionExecute: false });
    assert.ok(withData.dataFactIds.length > 0);

    const causesOnly = traverseOntology(def, ["event"], 3, { relationKinds: ["causes"] });
    const allFromEvent = traverseOntology(def, ["event"], 3);
    assert.ok(causesOnly.relationIds.length <= allFromEvent.relationIds.length);
    assert.ok(allFromEvent.entityIds.length >= causesOnly.entityIds.length);

    const versioned = await tryOntologyAwarePlan("공장 생산 지연 납기 분석", "run_test");
    assert.ok(versioned.handled && versioned.run?.ontologyPlan);

    const agent = await runProductAgent("A 공장에서 생산 지연이 발생한 원인을 분석하고 납기 지연 가능성을 알려줘");
    assert.ok(agent.ontologyPlan, agent.message);
    assert.ok(agent.phases.some((p) => p.id === "traverse" || p.label === "ontology_traverse"));
    assert.match(agent.message, /missing=/);

    const blocked = await runProductAgent("공장 지연 분석", "guest", { allowActionExecute: false });
    assert.ok(blocked.ontologyPlan?.missing.some((m) => m.includes("action_execute_not_granted") || m.includes("no_verified")));

    console.log("test-ontology-agent-plan: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.DATA_POOL_ROOT;
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});