import { test, expect } from "@playwright/test";

/**
 * Local vertical (file SSOT) — no Vercel/Supabase required.
 * Covers Hub create→publish→discover, Agent shop, Studio Ontology/Composer/Simulation honesty.
 */
test.describe("hub studio vertical (file SSOT)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("product publish → discovery → agent recommend (API)", async ({ request }) => {
    const created = await request.post("/api/platform/unified-resources", {
      data: { creatorId: "e2e", resourceType: "product", title: "E2E 에어팟" },
    });
    expect(created.ok()).toBeTruthy();
    const createdJson = (await created.json()) as {
      resource: {
        resourceId: string;
        payload: {
          kind: string;
          product: Record<string, unknown>;
        };
      };
    };
    const id = createdJson.resource.resourceId;
    expect(id).toBeTruthy();

    const configured = {
      ...createdJson.resource,
      title: "E2E 에어팟 프로",
      description: "중고",
      visibility: "public",
      payload: {
        kind: "product",
        product: {
          ...createdJson.resource.payload.product,
          priceKrw: 180000,
          category: "audio",
          condition: "good",
          imageUrls: ["https://example.com/e2e-airpods.jpg"],
          tradeMode: "shipping",
        },
      },
    };

    const put = await request.put(`/api/platform/unified-resources/${id}`, {
      data: configured,
    });
    expect(put.ok()).toBeTruthy();

    const validated = await request.post(`/api/platform/unified-resources/${id}/validate`);
    expect(validated.ok()).toBeTruthy();

    const published = await request.post(`/api/platform/unified-resources/${id}/publish`, {
      data: { approved: true, actorId: "e2e" },
    });
    expect(published.ok()).toBeTruthy();

    const discovery = await request.get("/api/platform/resource-discovery?q=에어팟");
    expect(discovery.ok()).toBeTruthy();
    const discoveryJson = (await discovery.json()) as {
      hits: Array<{ title: string; visibility: string }>;
    };
    expect(discoveryJson.hits.some((h) => h.title.includes("에어팟"))).toBeTruthy();
    expect(discoveryJson.hits.every((h) => h.visibility === "public" || h.visibility === "unlisted")).toBeTruthy();

    const agent = await request.post("/api/platform/agent/run", {
      data: { utterance: "중고 에어팟 찾아줘", actorId: "e2e" },
    });
    expect(agent.ok()).toBeTruthy();
    const agentJson = (await agent.json()) as {
      run: {
        unifiedDiscover?: {
          hits: unknown[];
          recommends?: unknown[];
          inquiries?: unknown[];
        };
        message: string;
      };
    };
    expect(agentJson.run.unifiedDiscover?.hits.length).toBeGreaterThan(0);
    expect(agentJson.run.unifiedDiscover?.recommends?.length ?? 0).toBeGreaterThan(0);
    expect(agentJson.run.unifiedDiscover?.inquiries?.length ?? 0).toBe(0);
    expect(agentJson.run.message).not.toMatch(/checkout|결제 완료/i);

    const unscoped = await request.get("/api/platform/resource-inquiries");
    expect(unscoped.status()).toBe(400);
  });

  async function dismissLocaleWelcome(page: import("@playwright/test").Page) {
    const dialog = page.locator('[aria-labelledby="rimvio-locale-welcome-title"]');
    try {
      await dialog.waitFor({ state: "visible", timeout: 5_000 });
    } catch {
      return;
    }
    await dialog.getByRole("button").click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
  }

  test("hub resources + agent pages load without external hub iframe", async ({ page }) => {
    await page.goto("/hub/resources", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 60_000 });
    await dismissLocaleWelcome(page);
    await expect(page.locator("iframe")).toHaveCount(0);

    await page.goto("/platform/agent", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 60_000 });
    await expect(page).not.toHaveURL(/hub\.rimvio\.com/);
  });

  test("studio project Ontology / Composer / Simulation honesty", async ({ page, request }) => {
    const created = await request.post("/api/platform/studio/projects", {
      data: { name: "E2E Studio Vertical" },
    });
    expect(created.ok()).toBeTruthy();
    const createdJson = (await created.json()) as { project: { id: string } };
    const projectId = createdJson.project.id;

    await page.goto(`/platform/studio/${projectId}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 60_000 });
    await dismissLocaleWelcome(page);
    await expect(page).not.toHaveURL(/hub\.rimvio\.com/);

    // Workspace nav (not Resource Pools quick chips) — prefer the taller tab buttons.
    await page.locator("button.shrink-0", { hasText: "Ontology" }).click();
    await expect(page.getByText(/Digital Ontology Studio/i).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.locator("button.shrink-0", { hasText: "Composer" }).click();
    await expect(page.getByText(/Discovery plan|Composition|dry-run|Validate|실행/i).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.locator("button.shrink-0", { hasText: "Simulation" }).click();
    await expect(page.getByText("MISSING", { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/엔진 미구현|not shipped|가짜 결과/i).first()).toBeVisible();
  });
});
