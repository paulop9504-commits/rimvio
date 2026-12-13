import path from "node:path";
import { mkdir } from "node:fs/promises";
import type { Browser, BrowserContext, Page, ConsoleMessage } from "playwright";
import { ensureDir, newId, platformRoot } from "@/lib/action-platform/store";

export type BrowserSession = {
  id: string;
  projectId: string;
  createdAt: string;
  url: string | null;
  closed: boolean;
};

type LiveSession = {
  meta: BrowserSession;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  consoleErrors: string[];
  networkErrors: string[];
};

const sessions = new Map<string, LiveSession>();

async function loadPlaywright() {
  const pw = await import("playwright");
  return pw;
}

function screenshotDir(sessionId: string): string {
  return path.join(platformRoot(), "browser", sessionId);
}

export async function browserLaunch(projectId: string, options?: { headless?: boolean }): Promise<BrowserSession> {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({
    headless: options?.headless ?? true,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  const meta: BrowserSession = {
    id: newId("br"),
    projectId,
    createdAt: new Date().toISOString(),
    url: null,
    closed: false,
  };
  const live: LiveSession = {
    meta,
    browser,
    context,
    page,
    consoleErrors: [],
    networkErrors: [],
  };
  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") live.consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => {
    live.consoleErrors.push(error.message);
  });
  page.on("requestfailed", (request) => {
    live.networkErrors.push(`${request.failure()?.errorText ?? "failed"} ${request.url()}`);
  });
  sessions.set(meta.id, live);
  await ensureDir(screenshotDir(meta.id));
  return meta;
}

function requireSession(sessionId: string): LiveSession {
  const live = sessions.get(sessionId);
  if (!live || live.meta.closed) throw new Error(`browser session not found: ${sessionId}`);
  return live;
}

export async function browserNavigate(sessionId: string, url: string): Promise<{ url: string; title: string }> {
  const live = requireSession(sessionId);
  await live.page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  live.meta.url = live.page.url();
  return { url: live.page.url(), title: await live.page.title() };
}

export async function browserOpen(sessionId: string, url: string) {
  return browserNavigate(sessionId, url);
}

export async function browserInspect(sessionId: string): Promise<{
  url: string;
  title: string;
  readyState: string;
  consoleErrorCount: number;
  networkErrorCount: number;
}> {
  const live = requireSession(sessionId);
  const readyState = await live.page.evaluate(() => document.readyState);
  return {
    url: live.page.url(),
    title: await live.page.title(),
    readyState,
    consoleErrorCount: live.consoleErrors.length,
    networkErrorCount: live.networkErrors.length,
  };
}

export async function browserGetDom(sessionId: string, selector?: string): Promise<{ html: string }> {
  const live = requireSession(sessionId);
  if (selector) {
    const html = await live.page.locator(selector).first().innerHTML({ timeout: 5_000 }).catch(() => "");
    return { html: html.slice(0, 50_000) };
  }
  const html = await live.page.content();
  return { html: html.slice(0, 80_000) };
}

export async function browserGetScreenshot(sessionId: string): Promise<{ path: string; href: string }> {
  const live = requireSession(sessionId);
  const dir = screenshotDir(sessionId);
  await mkdir(dir, { recursive: true });
  const fileName = `shot_${Date.now()}.png`;
  const filePath = path.join(dir, fileName);
  await live.page.screenshot({ path: filePath, fullPage: true });
  return { path: filePath, href: `/api/platform/studio/browser/screenshots/${sessionId}/${fileName}` };
}

export async function browserGetConsoleErrors(sessionId: string): Promise<{ errors: string[] }> {
  return { errors: [...requireSession(sessionId).consoleErrors] };
}

export async function browserGetNetworkErrors(sessionId: string): Promise<{ errors: string[] }> {
  return { errors: [...requireSession(sessionId).networkErrors] };
}

export async function browserClick(sessionId: string, selector: string): Promise<{ ok: true }> {
  const live = requireSession(sessionId);
  await live.page.click(selector, { timeout: 10_000 });
  return { ok: true };
}

export async function browserType(sessionId: string, selector: string, text: string): Promise<{ ok: true }> {
  const live = requireSession(sessionId);
  await live.page.type(selector, text, { timeout: 10_000 });
  return { ok: true };
}

export async function browserFill(sessionId: string, selector: string, value: string): Promise<{ ok: true }> {
  const live = requireSession(sessionId);
  await live.page.fill(selector, value, { timeout: 10_000 });
  return { ok: true };
}

export async function browserSubmit(sessionId: string, selector: string): Promise<{ ok: true }> {
  const live = requireSession(sessionId);
  await live.page.locator(selector).evaluate((form) => {
    if (form instanceof HTMLFormElement) form.requestSubmit();
  });
  return { ok: true };
}

export async function browserReload(sessionId: string): Promise<{ url: string }> {
  const live = requireSession(sessionId);
  await live.page.reload({ waitUntil: "domcontentloaded" });
  live.meta.url = live.page.url();
  return { url: live.page.url() };
}

export async function browserSetViewport(sessionId: string, width: number, height: number): Promise<{ ok: true }> {
  const live = requireSession(sessionId);
  await live.page.setViewportSize({ width, height });
  return { ok: true };
}

export async function browserClose(sessionId: string): Promise<{ ok: true }> {
  const live = sessions.get(sessionId);
  if (!live) return { ok: true };
  live.meta.closed = true;
  await live.context.close().catch(() => undefined);
  await live.browser.close().catch(() => undefined);
  sessions.delete(sessionId);
  return { ok: true };
}

export function getBrowserSession(sessionId: string): BrowserSession | null {
  return sessions.get(sessionId)?.meta ?? null;
}
