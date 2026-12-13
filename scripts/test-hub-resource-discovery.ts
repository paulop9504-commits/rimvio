import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createUnifiedResource, putUnifiedResource } from "../lib/unified-resource/store";
import { runValidate, publishUnifiedResource } from "../lib/unified-resource/pipeline";
import { searchHubResources } from "../lib/resource-discovery/search";
import { scoreCandidate } from "../lib/resource-discovery/score";
import { validateCompositionDag } from "../lib/resource-composition/dag";
import { discoverPublishedForAgent } from "../lib/unified-resource/discover";
import { hubPostgresAvailable } from "../lib/hub-resource-db/sync";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-hubd-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    assert.equal(hubPostgresAvailable(), false);

    const draft = await createUnifiedResource({ creatorId: "guest", resourceType: "product", title: "애플 에어팟 프로 2세대" });
    if (draft.payload.kind !== "product") throw new Error("payload");
    const configured = {
      ...draft,
      visibility: "public" as const,
      payload: {
        kind: "product" as const,
        product: {
          ...draft.payload.product,
          priceKrw: 250000,
          category: "audio",
          condition: "good",
          imageUrls: ["https://example.com/a.jpg"],
        },
      },
    };
    await putUnifiedResource(configured);
    const ok = await runValidate(configured);
    const published = await publishUnifiedResource(ok, "guest");
    assert.equal(published.status, "published");

    const scored = scoreCandidate("중고 에어팟 찾아줘", {
      fileKey: published.resourceId,
      title: published.title,
      description: "중고",
      resourceType: "product",
      status: "published",
      visibility: "public",
      version: published.version,
      verificationStatus: "pass",
      purpose: null,
      updatedAt: published.updatedAt,
    });
    assert.ok(scored.executable);
    assert.ok(scored.score > 0.2);
    assert.equal(scored.consumeMode, "recommend");

    const search = await searchHubResources("중고 에어팟 찾아줘");
    assert.equal(search.source, "files");
    assert.ok(search.hits.some((h) => h.title.includes("에어팟") && h.executable));

    const agent = await discoverPublishedForAgent("중고 에어팟 찾아줘");
    assert.ok(agent.handled);
    assert.ok(agent.hits.length >= 1);

    const dag = validateCompositionDag({
      planId: "p1",
      utterance: "test",
      steps: [
        { stepId: "a", resourceId: "r1", dependsOn: ["b"], consumeMode: "query" },
        { stepId: "b", resourceId: "r2", dependsOn: ["a"], consumeMode: "query" },
      ],
    });
    assert.equal(dag.ok, false);
    assert.ok(dag.errors.some((e) => e.startsWith("cycle")));

    console.log("test-hub-resource-discovery: ok (files; postgres skipped without service role)");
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
