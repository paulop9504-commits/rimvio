import { spawn } from "node:child_process";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { resolveHostPlatform } from "@/lib/action-platform/os-local/host-platform";
import {
  defaultAllowlistedRoots,
  resolveMacosApp,
  resolveSafePath,
} from "@/lib/action-platform/os-local/sandbox-paths";
import type { OsLocalAdapter, OsLocalOp, OsLocalResult } from "@/lib/action-platform/os-local/types";

function baseResult(
  partial: Omit<OsLocalResult, "platform" | "adapter"> & { platform?: OsLocalResult["platform"] },
): OsLocalResult {
  return {
    platform: partial.platform ?? resolveHostPlatform(),
    adapter: "macos-local",
    accepted: partial.accepted,
    status: partial.status,
    message: partial.message,
    dryRun: partial.dryRun,
    data: partial.data,
  };
}

async function openApp(appPath: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const child = spawn("open", ["-a", appPath], {
      stdio: "ignore",
      detached: true,
    });
    child.on("error", (err) => resolve({ ok: false, detail: err.message }));
    child.unref();
    setTimeout(() => resolve({ ok: true, detail: "open launched" }), 200);
  });
}

/**
 * macOS Local Runtime adapter — allowlisted FS + app open.
 * Does NOT claim Accessibility / Paint / UI Automation (Phase 3+).
 */
export function createMacosLocalAdapter(): OsLocalAdapter {
  const platform = resolveHostPlatform();

  return {
    id: "macos-local",
    platform,
    isHostCompatible() {
      // Real ops bind to the actual Node process OS — not Discovery override.
      return process.platform === "darwin";
    },
    status() {
      const host = resolveHostPlatform();
      const compatible = process.platform === "darwin";
      return baseResult({
        accepted: true,
        status: compatible ? "ready" : "host_mismatch",
        message: compatible
          ? "macos-local ready (allowlisted FS + app open). Accessibility UI Automation not shipped."
          : `macos-local registered but process.platform=${process.platform} (discovery host=${host}) — real ops require darwin.`,
        dryRun: !compatible,
        platform: host,
        data: {
          ops: ["status", "list_dir", "read_file", "write_file", "launch_app"],
          accessibilityAutomation: false,
          allowlistedRoots: defaultAllowlistedRoots(),
          apps: ["textedit", "preview", "finder", "calculator"],
          processPlatform: process.platform,
        },
      });
    },
    async run(op: OsLocalOp, options = {}) {
      const host = resolveHostPlatform();
      const dryRun = options.dryRun === true;

      if (op.op === "status") {
        return this.status();
      }

      if (dryRun) {
        return baseResult({
          accepted: true,
          status: "dry_run",
          message: `Dry Run: macos-local would run ${op.op} (no FS/app mutation).`,
          dryRun: true,
          platform: host,
          data: { op, processPlatform: process.platform },
        });
      }

      if (process.platform !== "darwin") {
        return baseResult({
          accepted: false,
          status: "unsupported_platform",
          message: `macos-local real ops require darwin (process.platform=${process.platform}).`,
          dryRun: false,
          platform: host,
        });
      }

      if (op.op === "list_dir") {
        const safe = resolveSafePath(op.path);
        if (!safe.ok) {
          return baseResult({ accepted: false, status: "permission_denied", message: safe.reason, dryRun: false });
        }
        try {
          const entries = await readdir(safe.absolute, { withFileTypes: true });
          return baseResult({
            accepted: true,
            status: "listed",
            message: `listed ${entries.length} entries`,
            dryRun: false,
            data: {
              path: safe.absolute,
              entries: entries.slice(0, 200).map((e) => ({
                name: e.name,
                type: e.isDirectory() ? "dir" : e.isFile() ? "file" : "other",
              })),
            },
          });
        } catch (error) {
          return baseResult({
            accepted: false,
            status: "list_failed",
            message: error instanceof Error ? error.message : "list_dir failed",
            dryRun: false,
          });
        }
      }

      if (op.op === "read_file") {
        const safe = resolveSafePath(op.path);
        if (!safe.ok) {
          return baseResult({ accepted: false, status: "permission_denied", message: safe.reason, dryRun: false });
        }
        try {
          const buf = await readFile(safe.absolute);
          if (buf.byteLength > 512_000) {
            return baseResult({
              accepted: false,
              status: "too_large",
              message: "file exceeds 512KB Phase 2 read limit",
              dryRun: false,
            });
          }
          return baseResult({
            accepted: true,
            status: "read",
            message: `read ${buf.byteLength} bytes`,
            dryRun: false,
            data: {
              path: safe.absolute,
              encoding: "utf8",
              content: buf.toString("utf8"),
              bytes: buf.byteLength,
            },
          });
        } catch (error) {
          return baseResult({
            accepted: false,
            status: "read_failed",
            message: error instanceof Error ? error.message : "read_file failed",
            dryRun: false,
          });
        }
      }

      if (op.op === "write_file") {
        const safe = resolveSafePath(op.path);
        if (!safe.ok) {
          return baseResult({ accepted: false, status: "permission_denied", message: safe.reason, dryRun: false });
        }
        try {
          await mkdir(path.dirname(safe.absolute), { recursive: true });
          const content = String(op.content ?? "");
          if (Buffer.byteLength(content, "utf8") > 512_000) {
            return baseResult({
              accepted: false,
              status: "too_large",
              message: "content exceeds 512KB Phase 2 write limit",
              dryRun: false,
            });
          }
          await writeFile(safe.absolute, content, "utf8");
          return baseResult({
            accepted: true,
            status: "written",
            message: `wrote ${Buffer.byteLength(content, "utf8")} bytes`,
            dryRun: false,
            data: { path: safe.absolute, bytes: Buffer.byteLength(content, "utf8") },
          });
        } catch (error) {
          return baseResult({
            accepted: false,
            status: "write_failed",
            message: error instanceof Error ? error.message : "write_file failed",
            dryRun: false,
          });
        }
      }

      if (op.op === "launch_app") {
        const app = resolveMacosApp(op.appId);
        if (!app.ok) {
          return baseResult({ accepted: false, status: "app_not_allowlisted", message: app.reason, dryRun: false });
        }
        try {
          await access(app.entry.path, fsConstants.F_OK);
        } catch {
          return baseResult({
            accepted: false,
            status: "app_missing",
            message: `${app.entry.label} not found at ${app.entry.path}`,
            dryRun: false,
          });
        }
        const launched = await openApp(app.entry.path);
        if (!launched.ok) {
          return baseResult({
            accepted: false,
            status: "launch_failed",
            message: launched.detail,
            dryRun: false,
          });
        }
        return baseResult({
          accepted: true,
          status: "launched",
          message: `Launched ${app.entry.label} (allowlisted open -a). Not UI Automation.`,
          dryRun: false,
          data: { appId: app.id, path: app.entry.path },
        });
      }

      return baseResult({
        accepted: false,
        status: "unknown_op",
        message: "unknown macos-local op",
        dryRun: false,
      });
    },
  };
}

let singleton: OsLocalAdapter | null = null;

export function getMacosLocalAdapter(): OsLocalAdapter {
  if (!singleton) singleton = createMacosLocalAdapter();
  return singleton;
}

/** Test helper — drop cached adapter after RIMVIO_OS_PLATFORM changes. */
export function resetMacosLocalAdapterForTests(): void {
  singleton = null;
}
