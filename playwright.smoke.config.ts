import { defineConfig } from "@playwright/test";

/** Against an already-running Next server (default :3000). No webServer spawn. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: [
    "**/hub-creator-studio-smoke.spec.ts",
    "**/hub-studio-vertical.spec.ts",
  ],
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL?.trim() || "http://127.0.0.1:3000",
    trace: "off",
    locale: "ko-KR",
    browserName: "chromium",
    viewport: { width: 1280, height: 800 },
  },
  timeout: 60_000,
});
