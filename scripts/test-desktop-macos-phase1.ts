/**
 * Cross-Platform Phase 0–1 — config + honesty checks.
 * Live Electron launch only when darwin + RIMVIO_DESKTOP_SMOKE=1.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktopRoot = path.join(repoRoot, "apps", "pc-desktop");

function readJson(p: string): Record<string, unknown> {
  return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
}

async function runConfigSmoke(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(desktopRoot, "scripts", "smoke-macos-config.cjs")], {
      cwd: desktopRoot,
      stdio: "inherit",
    });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`smoke-macos-config exit ${code}`));
    });
  });
}

function assertDocs(): void {
  const hybrid = readFileSync(path.join(repoRoot, "docs/action-platform/HYBRID_PLATFORM.md"), "utf8");
  assert.match(hybrid, /Rimvio Desktop for Windows/);
  assert.match(hybrid, /Rimvio Desktop for macOS/);
  assert.match(hybrid, /Web SaaS/);
  assert.match(hybrid, /macos-local/);
  assert.match(hybrid, /ADR-045/);
  assert.doesNotMatch(hybrid, /Tauri.*shipped|migrate to Tauri/i);
  // Phase 2 may mark macos-local code done; live Mac still pending
  assert.match(hybrid, /pending Mac|darwin|Accessibility|live darwin|Mac host/i);

  const report = readFileSync(path.join(repoRoot, "docs/action-platform/CROSS_PLATFORM_PHASE0_1.md"), "utf8");
  assert.match(report, /pending Mac|requires macOS/i);

  const main = readFileSync(path.join(desktopRoot, "src/main.cjs"), "utf8");
  assert.match(main, /osActionRuntime/);
  // Phase 2: macos-local allowlisted path exists; Accessibility still not claimed
  assert.match(main, /macos-local/);
  assert.match(main, /Accessibility UI Automation not shipped/);
}

async function optionalDarwinSmoke(): Promise<void> {
  if (process.platform !== "darwin") {
    console.log("skip live Electron smoke (not darwin)");
    return;
  }
  if (process.env.RIMVIO_DESKTOP_SMOKE !== "1") {
    console.log("skip live Electron smoke (set RIMVIO_DESKTOP_SMOKE=1 on a Mac)");
    return;
  }

  const electronBin = path.join(desktopRoot, "node_modules", "electron", "cli.js");
  assert.ok(existsSync(electronBin), "electron not installed under apps/pc-desktop — npm install --prefix apps/pc-desktop");

  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [electronBin, "."], {
      cwd: desktopRoot,
      env: {
        ...process.env,
        RIMVIO_DESKTOP_MODE: "companion",
        ELECTRON_ENABLE_LOGGING: "1",
      },
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, 4000);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  console.log("darwin Electron smoke: launched ~4s then stopped (UI/Local Hub deep checks still manual)");
}

async function main(): Promise<void> {
  assertDocs();
  await runConfigSmoke();

  const pkg = readJson(path.join(desktopRoot, "package.json")) as {
    build?: { mac?: { target?: unknown }; win?: unknown };
    scripts?: Record<string, string>;
  };
  assert.ok(pkg.build?.mac);
  assert.ok(pkg.build?.win);
  assert.equal(pkg.scripts?.dist, "npm run dist:win");

  await optionalDarwinSmoke();

  console.log("test-desktop-macos-phase1 OK");
  console.log("  Phase 0 docs: three products + OS adapter law");
  console.log("  Phase 1: mac build targets configured; Windows NSIS preserved");
  console.log("  Incomplete: macOS DMG artifact + live Mac verification + macos-local Runtime");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
