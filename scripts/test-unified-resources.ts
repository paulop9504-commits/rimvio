import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createUnifiedResource,
  deleteUnifiedResource,
  getUnifiedResource,
  listUnifiedResources,
} from "../lib/unified-resource/store";
import { publishUnifiedResource, runValidate, saveConfigure } from "../lib/unified-resource/pipeline";
import { getResource } from "../lib/resource-pools/catalog";
import { discoverPublishedForAgent } from "../lib/unified-resource/discover";
import { runProductAgent } from "../lib/action-platform/agent";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-ur-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");

  try {
    const product = await createUnifiedResource({ creatorId: "guest", resourceType: "product", title: "Untitled" });
    const invalid = await runValidate(product);
    assert.equal(invalid.validation?.status, "fail");

    if (invalid.payload.kind !== "product") throw new Error("payload");
    const configured = await saveConfigure({
      ...invalid,
      title: "애플 에어팟 프로 2세대",
      description: "중고 에어팟",
      visibility: "public",
      payload: {
        kind: "product",
        product: {
          ...invalid.payload.product,
          priceKrw: 250000,
          category: "audio",
          condition: "거의 새것",
          imageUrls: ["https://example.com/airpods.jpg"],
          tradeMode: "shipping",
        },
      },
    });
    const ok = await runValidate(configured);
    assert.equal(ok.validation?.status, "pass");

    const published = await publishUnifiedResource(ok, "guest");
    assert.equal(published.status, "published");
    const passport = await getResource("product", published.resourceId, published.version);
    assert.ok(passport);
    assert.equal(passport!.purpose, "consume:recommend");

    const blocked = await deleteUnifiedResource(published.resourceId);
    assert.equal(blocked.ok, false);

    const listed = await listUnifiedResources({ type: "product", status: "published" });
    assert.equal(listed.length, 1);

    const shop = await discoverPublishedForAgent("중고 에어팟 찾아줘");
    assert.ok(shop.handled);
    assert.equal(shop.hits[0]?.title, "애플 에어팟 프로 2세대");
    assert.equal(shop.hits[0]?.consumeMode, "recommend");

    const agent = await runProductAgent("중고 에어팟 찾아줘");
    assert.ok(agent.unifiedDiscover?.hits.length);

    const agentType = await createUnifiedResource({ creatorId: "guest", resourceType: "agent", title: "My Agent" });
    if (agentType.payload.kind === "agent") {
      agentType.payload.agent.instructions = "help";
    }
    const agentVal = await runValidate(agentType);
    assert.equal(agentVal.validation?.status, "fail");
    await assert.rejects(() => publishUnifiedResource(agentVal, "guest"));

    const knowledge = await createUnifiedResource({ creatorId: "guest", resourceType: "knowledge", title: "가이드" });
    if (knowledge.payload.kind === "knowledge") {
      knowledge.payload.knowledge.body = "A".repeat(30);
      knowledge.payload.knowledge.source = "internal";
    }
    const kOk = await runValidate({ ...knowledge, title: "재무 가이드" });
    const kPub = await publishUnifiedResource(kOk, "guest");
    assert.equal(kPub.publishedPoolRef?.pool, "knowledge");

    const gone = await getUnifiedResource("nope");
    assert.equal(gone, null);

    console.log("test-unified-resources: ok");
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
