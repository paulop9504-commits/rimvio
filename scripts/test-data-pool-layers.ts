import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { queryFacts } from "../lib/data-pool/access";
import { projectPackageLayers, verifyOriginalIntegrity } from "../lib/data-pool/layers";
import { getRawIngest, putRawIngest } from "../lib/data-pool/store";
import { isWriteOnceViolation, writeOnceFile } from "../lib/data-pool/write-once";
import {
  applyMapping,
  canonicalizePackage,
  parsePackage,
  uploadPackage,
  validatePackage,
} from "../lib/data-pool/workspace/pipeline";
import { packageBlobPath } from "../lib/data-pool/workspace/store";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-layers-"));
  process.env.DATA_POOL_ROOT = root;
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");

  try {
    const csvPath = path.join(root, "sample.csv");
    await writeFile(
      csvPath,
      "entity_id,metric_id,value,unit,period\nKRX:LAYERS:demo,revenue,5000,KRW,2026-Q3\n",
    );
    const { readFile } = await import("node:fs/promises");
    const bytes = await readFile(csvPath);

    const pkg = await uploadPackage({
      ownerId: "layers",
      fileName: "sample.csv",
      contentType: "text/csv",
      bytes,
      license: "CC0",
      sourceLabel: "layers fixture",
    });

    // Original blob is write-once
    let blobBlocked = false;
    try {
      await writeOnceFile(packageBlobPath(pkg.blobPath), Buffer.from("tamper"));
    } catch (error) {
      blobBlocked = isWriteOnceViolation(error);
    }
    assert.equal(blobBlocked, true);

    const integrityBefore = await verifyOriginalIntegrity(pkg.id);
    assert.equal(integrityBefore.ok, true);

    await parsePackage(pkg.id);
    await applyMapping(pkg.id, {
      entity_id: "entity_id",
      metric_id: "metric_id",
      value: "value",
      unit: "unit",
      period: "period",
    });
    await validatePackage(pkg.id);
    const canonical = await canonicalizePackage(pkg.id, { approved: true, actorId: "layers" });
    assert.ok(canonical.canonical?.observationIds.length);

    const layers = await projectPackageLayers(pkg.id);
    assert.ok(layers);
    assert.equal(layers!.original.immutable, true);
    assert.equal(layers!.original.intact, true);
    assert.equal(layers!.original.sha256, pkg.sha256);
    assert.ok((layers!.structured.observations.length ?? 0) >= 1);
    assert.equal(
      layers!.structured.observations[0]?.originalSha256,
      pkg.sha256,
      "structured rows must lineage to original hash",
    );
    // Creator upload must not become Agent truth
    assert.equal(layers!.canonical.issuedFacts.length, 0);
    assert.match(layers!.law, /Original ≠ Structured ≠ Canonical/);

    const facts = await queryFacts({
      entityId: "KRX:LAYERS:demo",
      metricIds: ["revenue"],
      period: "2026-Q3",
      requireVerified: true,
    });
    assert.equal(facts.facts.length, 0);

    // Raw ingest write-once
    const obsId = layers!.structured.observations[0]!.observationId;
    const rawId = layers!.structured.observations[0]!.rawIngestId;
    const raw = await getRawIngest(rawId);
    assert.ok(raw);
    let rawBlocked = false;
    try {
      await putRawIngest({ ...raw!, payload: { tampered: true } });
    } catch (error) {
      rawBlocked = isWriteOnceViolation(error);
    }
    assert.equal(rawBlocked, true);
    assert.ok(obsId);

    console.log("test-data-pool-layers: ok");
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
