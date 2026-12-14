import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createProject, writeProjectFile } from "../lib/action-platform/studio";
import {
  getStudioQualitySnapshot,
  searchStudioProject,
} from "../lib/action-platform/studio-quality";
import { hubPostgresAvailable } from "../lib/hub-resource-db/sync";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-studio-q-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    assert.equal(hubPostgresAvailable(), false);
    const project = await createProject("P2 Quality");
    await writeProjectFile(
      project.id,
      "action.json",
      JSON.stringify({ name: "demo-action", note: "searchable-token-xyz" }, null, 2),
    );
    await writeProjectFile(
      project.id,
      "rimvio.resources.json",
      JSON.stringify({ version: 1, resources: [], updatedAt: new Date().toISOString() }, null, 2),
    );

    const search = await searchStudioProject(project.id, "searchable-token-xyz");
    assert.ok(search.hits.some((hit) => hit.path === "action.json"));

    const pathHit = await searchStudioProject(project.id, "action.json");
    assert.ok(pathHit.hits.some((hit) => hit.kind === "file"));

    const quality = await getStudioQualitySnapshot(project.id);
    assert.ok(quality);
    assert.equal(quality!.validation.guideline, "none");
    assert.equal(quality!.publishGate.canPublish, false);
    assert.ok(quality!.publishGate.blockers.includes("no_release_package"));
    assert.equal(quality!.dependencies.length, 0);
    assert.equal(quality!.deployments.actionId, null);

    console.log("test-studio-quality: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
