import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  analyzeHubRlsSql,
  assertActorOwns,
  assertInquiryListScoped,
  canViewerSeeResource,
  HUB_RLS_MIGRATIONS,
  isPublicDiscoverable,
} from "../lib/platform-security";
import { searchHubResources } from "../lib/resource-discovery/search";
import { createUnifiedResource, putUnifiedResource } from "../lib/unified-resource/store";
import { publishUnifiedResource, runValidate } from "../lib/unified-resource/pipeline";
import { hubPostgresAvailable } from "../lib/hub-resource-db/sync";

async function main(): Promise<void> {
  const files: Record<string, string> = {};
  for (const name of HUB_RLS_MIGRATIONS) {
    files[name] = await readFile(path.join(process.cwd(), "supabase", "migrations", name), "utf8");
  }
  const checks = analyzeHubRlsSql(files);
  for (const check of checks) {
    assert.equal(check.passed, true, `${check.id}: ${check.detail}`);
  }

  assert.equal(isPublicDiscoverable({ status: "published", visibility: "public" }), true);
  assert.equal(isPublicDiscoverable({ status: "published", visibility: "private" }), false);
  assert.equal(isPublicDiscoverable({ status: "draft", visibility: "public" }), false);
  assert.equal(
    canViewerSeeResource({
      status: "draft",
      visibility: "private",
      creatorId: "owner",
      viewerId: "owner",
    }),
    true,
  );
  assert.equal(
    canViewerSeeResource({
      status: "draft",
      visibility: "private",
      creatorId: "owner",
      viewerId: "other",
    }),
    false,
  );

  assert.equal(assertActorOwns({ actorId: "a", ownerId: "a" }).ok, true);
  assert.equal(assertActorOwns({ actorId: "a", ownerId: "b" }).ok, false);
  assert.equal(assertInquiryListScoped({}).ok, false);
  assert.equal(assertInquiryListScoped({ resourceId: "ur_1" }).ok, true);

  // File Discovery must not surface private drafts
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-rls-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.equal(hubPostgresAvailable(), false);

  try {
    const draft = await createUnifiedResource({
      creatorId: "owner",
      resourceType: "product",
      title: "비밀 에어팟 초안",
    });
    if (draft.payload.kind !== "product") throw new Error("payload");
    await putUnifiedResource({
      ...draft,
      visibility: "private",
      payload: {
        kind: "product",
        product: {
          ...draft.payload.product,
          priceKrw: 1,
          category: "audio",
          condition: "new",
          imageUrls: ["https://example.com/x.jpg"],
        },
      },
    });

    const publicDraft = await createUnifiedResource({
      creatorId: "owner",
      resourceType: "product",
      title: "공개 에어팟",
    });
    if (publicDraft.payload.kind !== "product") throw new Error("payload");
    const configured = {
      ...publicDraft,
      title: "공개 에어팟",
      visibility: "public" as const,
      payload: {
        kind: "product" as const,
        product: {
          ...publicDraft.payload.product,
          priceKrw: 200000,
          category: "audio",
          condition: "good",
          imageUrls: ["https://example.com/p.jpg"],
        },
      },
    };
    await putUnifiedResource(configured);
    const ok = await runValidate(configured);
    await publishUnifiedResource(ok, "owner");

    const found = await searchHubResources("에어팟");
    assert.ok(found.hits.every((h) => h.visibility === "public" || h.visibility === "unlisted"));
    assert.ok(!found.hits.some((h) => h.title.includes("비밀")));
    assert.ok(found.hits.some((h) => h.title.includes("공개")));

    // Marker file proves 083 exists for apply pipeline
    await writeFile(path.join(root, "ok.txt"), "ok");
    console.log("test-platform-rls-security: ok");
    console.log(JSON.stringify({ checks: checks.length, hits: found.hits.length }, null, 2));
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
