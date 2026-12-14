import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveCreatorNativeSection, CREATOR_NATIVE_NAV } from "../lib/hub-creator/native-sections";
import { CREATOR_HUB_LINKS } from "../lib/hub-bridge/creator-hub-links";
import { createUnifiedResource, putUnifiedResource } from "../lib/unified-resource/store";
import { runValidate, publishUnifiedResource } from "../lib/unified-resource/pipeline";
import { listUnifiedResources } from "../lib/unified-resource/store";

async function main(): Promise<void> {
  assert.equal(resolveCreatorNativeSection(undefined), "home");
  assert.equal(resolveCreatorNativeSection(["learn"]), "learn");
  assert.equal(resolveCreatorNativeSection(["test"]), "test");
  assert.equal(resolveCreatorNativeSection(["published"]), "published");
  assert.equal(resolveCreatorNativeSection(["view", "registry"]), "registry");
  assert.equal(resolveCreatorNativeSection(["view", "runs"]), "runs");
  assert.equal(resolveCreatorNativeSection(["unknown", "path"]), "home");

  assert.ok(CREATOR_NATIVE_NAV.every((row) => row.href.startsWith("/hub/creator")));
  assert.ok(CREATOR_HUB_LINKS.every((row) => row.embedHref.startsWith("/hub/creator")));
  assert.ok(!CREATOR_HUB_LINKS.some((row) => row.embedHref.includes("rimvio.com")));

  const root = await mkdtemp(path.join(tmpdir(), "rimvio-creator-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    const draft = await createUnifiedResource({
      creatorId: "guest",
      resourceType: "knowledge",
      title: "Creator native guide",
    });
    if (draft.payload.kind !== "knowledge") throw new Error("payload");
    const configured = {
      ...draft,
      visibility: "public" as const,
      payload: {
        kind: "knowledge" as const,
        knowledge: {
          ...draft.payload.knowledge,
          body: "Local Creator Hub replaces the external iframe with native routes.",
          source: "rimvio://hub/creator",
        },
      },
    };
    await putUnifiedResource(configured);
    const validated = await runValidate(configured);
    const published = await publishUnifiedResource(validated, "guest");
    assert.equal(published.status, "published");

    const listed = await listUnifiedResources({ status: "published" });
    assert.ok(listed.some((row) => row.resourceId === published.resourceId));

    console.log("test-hub-creator-native: ok");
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
