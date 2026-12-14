import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import {
  createInquiry,
  listInquiries,
  listRecommends,
  updateInquiryStatus,
} from "../lib/unified-resource/engage-store";
import { utteranceLooksLikeInquiry } from "../lib/unified-resource/engage";
import { createUnifiedResource, putUnifiedResource } from "../lib/unified-resource/store";
import { publishUnifiedResource, runValidate } from "../lib/unified-resource/pipeline";

async function publishProduct(title: string) {
  const draft = await createUnifiedResource({ creatorId: "seller", resourceType: "product", title });
  if (draft.payload.kind !== "product") throw new Error("payload");
  const configured = {
    ...draft,
    title,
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
  return publishUnifiedResource(ok, "seller");
}

async function publishService(title: string, inquiryEnabled = true) {
  const draft = await createUnifiedResource({ creatorId: "provider", resourceType: "service", title });
  if (draft.payload.kind !== "service") throw new Error("payload");
  const configured = {
    ...draft,
    title,
    visibility: "public" as const,
    payload: {
      kind: "service" as const,
      service: {
        ...draft.payload.service,
        scope: "로고 디자인 1안",
        priceNote: "협의",
        inquiryEnabled,
        orderEnabled: false,
      },
    },
  };
  await putUnifiedResource(configured);
  const ok = await runValidate(configured);
  return publishUnifiedResource(ok, "provider");
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-engage-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    assert.equal(utteranceLooksLikeInquiry("견적 문의드려요"), true);
    assert.equal(utteranceLooksLikeInquiry("중고 에어팟 찾아줘"), false);

    const product = await publishProduct("애플 에어팟 프로 2세대");
    const service = await publishService("로고 디자인 서비스");
    const blocked = await publishService("문의 불가 서비스", false);

    const apiInq = await createInquiry({
      resourceId: product.resourceId,
      inquirerId: "buyer",
      message: "배송 가능한가요?",
      source: "api",
    });
    assert.equal(apiInq.ok, true);
    if (!apiInq.ok) throw new Error("create");
    assert.equal(apiInq.inquiry.status, "open");

    const denied = await createInquiry({
      resourceId: blocked.resourceId,
      inquirerId: "buyer",
      message: "문의합니다",
    });
    assert.equal(denied.ok, false);
    if (denied.ok) throw new Error("should deny");
    assert.equal(denied.reason, "inquiry_disabled");

    const updated = await updateInquiryStatus(apiInq.inquiry.inquiryId, "replied", "seller");
    assert.equal(updated.ok, true);
    if (!updated.ok) throw new Error("update");
    assert.equal(updated.inquiry.status, "replied");

    const recommendRun = await runProductAgent("중고 에어팟 찾아줘", { actorId: "buyer" });
    assert.ok(recommendRun.unifiedDiscover?.hits.length);
    assert.ok((recommendRun.unifiedDiscover?.recommends?.length ?? 0) >= 1);
    assert.equal(recommendRun.unifiedDiscover?.inquiries?.length ?? 0, 0);
    assert.ok(!/checkout|결제|주문\s*완료/i.test(recommendRun.message));

    const listedRec = await listRecommends({ resourceId: product.resourceId });
    assert.ok(listedRec.length >= 1);

    const inquireRun = await runProductAgent("로고 디자인 서비스 견적 문의", {
      actorId: "buyer",
    });
    assert.ok(inquireRun.unifiedDiscover?.hits.some((h) => h.resourceId === service.resourceId));
    assert.ok((inquireRun.unifiedDiscover?.inquiries?.length ?? 0) >= 1);
    assert.ok(inquireRun.unifiedDiscover?.inquiries?.every((row) => row.status === "open"));

    const open = await listInquiries({ resourceId: service.resourceId, status: "open" });
    assert.ok(open.length >= 1);
    assert.equal(open[0]?.creatorId, "provider");
    assert.equal(open[0]?.inquirerId, "buyer");

    console.log("test-resource-engage: ok");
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
