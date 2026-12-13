import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyMapping,
  canonicalizePackage,
  parsePackage,
  publishPackage,
  uploadPackage,
  validatePackage,
  readGridPage,
} from "../lib/data-pool/workspace/pipeline";
import { getResource, listResources } from "../lib/resource-pools/catalog";
import { queryFacts } from "../lib/data-pool/access";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-dw-"));
  process.env.DATA_POOL_ROOT = root;
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");

  const csvPath = path.join(root, "sample.csv");
  await writeFile(
    csvPath,
    "entity_id,metric_id,value,unit,period\nKRX:TEST:demo,revenue,1000,KRW,2026-Q3\n",
  );

  try {
    const { readFile } = await import("node:fs/promises");
    const bytes = await readFile(csvPath);
    const pkg = await uploadPackage({
      ownerId: "e2e",
      fileName: "sample.csv",
      contentType: "text/csv",
      bytes,
      license: "CC0",
      sourceLabel: "e2e fixture",
    });
    assert.equal(pkg.lifecycle, "uploaded");

    const parsed = await parsePackage(pkg.id);
    assert.equal(parsed.lifecycle, "parsed");
    assert.ok(parsed.parsed && parsed.parsed.rowCount === 1);

    const grid = await readGridPage(pkg.id, { page: 1, pageSize: 50 });
    assert.equal(grid.totalRows, 1);
    assert.equal(grid.rows[0]?.entity_id, "KRX:TEST:demo");

    await applyMapping(pkg.id, {
      entity_id: "entity_id",
      metric_id: "metric_id",
      value: "value",
      unit: "unit",
      period: "period",
    });

    const validated = await validatePackage(pkg.id);
    assert.equal(validated.lifecycle, "validated");
    assert.equal(validated.validation?.status, "pass");

    const canonical = await canonicalizePackage(pkg.id, { approved: true, actorId: "e2e" });
    assert.equal(canonical.lifecycle, "canonical");
    assert.ok(canonical.canonical?.observationIds.length);

    const published = await publishPackage(pkg.id, {
      approved: true,
      actorId: "e2e",
      visibility: "private",
    });
    assert.equal(published.lifecycle, "published");

    const resource = await getResource("data", `dataset.${pkg.id}`, pkg.version);
    assert.ok(resource);
    assert.equal(resource?.permissions.join(","), "owner:read");

    const catalog = await listResources("data");
    assert.ok(catalog.some((row) => row.id === `dataset.${pkg.id}`));

    const facts = await queryFacts({
      entityId: "KRX:TEST:demo",
      metricIds: ["revenue"],
      period: "2026-Q3",
      requireVerified: true,
    });
    assert.equal(facts.facts.length, 0, "creator_upload must not auto-verify as truth");

    const publicAttempt = await publishPackage(pkg.id, {
      approved: false,
      actorId: "e2e",
      visibility: "public",
    }).catch((error: Error) => error.message);
    assert.match(String(publicAttempt), /approval/i);

    console.log("test-data-workspace-e2e: ok");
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