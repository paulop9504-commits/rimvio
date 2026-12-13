import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createProject, deleteProject, listProjectFiles } from "../lib/action-platform/studio";
import {
  attachProjectResource,
  listAttachedResources,
  readProjectResourceManifest,
  seedMvpResourceCatalog,
  listResources,
  getResource,
  poolPhase,
  MVP_POOLS,
} from "../lib/resource-pools";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-resource-pools-"));
  process.env.ACTION_PLATFORM_ROOT = root;

  try {
    const seeded = await seedMvpResourceCatalog();
    assert.ok(seeded.length >= 6);
    assert.ok(seeded.every((row) => poolPhase(row.pool) <= 2));
    assert.ok(seeded.some((row) => row.pool === "formula"));

    const data = await getResource("data", "samsung.financials", "1.2.0");
    assert.ok(data);
    assert.equal(data!.verificationStatus, "trusted");
    assert.ok(data!.license);
    assert.ok(data!.permissions.length > 0);

    const listed = await listResources("data");
    assert.ok(listed.some((row) => row.id === "samsung.financials"));
    assert.ok(MVP_POOLS.includes("data"));

    const project = await createProject("samsung-analysis");
    const attached = await attachProjectResource(project.id, {
      pool: "data",
      id: "samsung.financials",
      version: "1.2.0",
    });
    assert.equal(attached.resource.id, "samsung.financials");

    const manifest = await readProjectResourceManifest(project.id);
    assert.equal(manifest.resources.length, 1);
    assert.equal(manifest.resources[0]?.id, "samsung.financials");

    const files = await listProjectFiles(project.id);
    assert.ok(files.some((file) => file.path === "rimvio.resources.json"));
    const body = files.find((file) => file.path === "rimvio.resources.json")!.contents;
    assert.ok(!body.includes("100000000000000")); // reference only — no fact payload copy

    const resolved = await listAttachedResources(project.id);
    assert.equal(resolved.length, 1);

    await deleteProject(project.id, "delete-project");
    console.log("test-resource-pools: ok");
    console.log(
      JSON.stringify(
        {
          mvpCount: seeded.length,
          attached: manifest.resources[0],
          referenceOnly: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

void main();
