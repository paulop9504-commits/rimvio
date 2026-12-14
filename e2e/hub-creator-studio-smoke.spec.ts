import { test, expect } from "@playwright/test";

/**
 * Smoke — Creator native (no iframe), Hub resources, Studio/Agent.
 * Prefer a warm Next server (PLAYWRIGHT_BASE_URL). First compile can exceed 60s.
 */
test.describe("hub creator / studio smoke", () => {
  test.describe.configure({ timeout: 120_000 });

  test("creator home is native (no iframe)", async ({ page }) => {
    await page.goto("/hub/creator", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /도메인 학습|Domain learn/i })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.getByText(/iframe은 사용하지 않습니다|iframe is not used/i)).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "시험", exact: true })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "게시함", exact: true })).toBeVisible();
  });

  test("creator published + registry + runs load", async ({ page }) => {
    await page.goto("/hub/creator/published", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /도메인 학습|Domain learn/i })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator("iframe")).toHaveCount(0);

    await page.goto("/hub/creator/view/registry", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Resource Pools/i).first()).toBeVisible({ timeout: 60_000 });

    await page.goto("/hub/creator/view/runs", { waitUntil: "domcontentloaded" });
    await expect(page.getByText(/로컬 Evidence|Evidence/i).first()).toBeVisible({
      timeout: 60_000,
    });
  });

  test("create resource page lists types", async ({ page }) => {
    await page.goto("/hub/resources/new", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /어떤 자원을/i })).toBeVisible({
      timeout: 60_000,
    });
  });

  test("studio home and agent surfaces respond", async ({ page }) => {
    await page.goto("/platform/studio", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 60_000 });
    await expect(page).not.toHaveURL(/hub\.rimvio\.com/);

    await page.goto("/platform/agent", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 60_000 });
  });
});

