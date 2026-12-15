/**
 * Safe HTTPS download — allowlisted hosts, size/timeout limits, SHA-256 when known.
 */
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { assertSafeDownloadUrl } from "@/lib/action-platform/software/discover";

export const DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024; // 200MB
export const DOWNLOAD_TIMEOUT_MS = 60_000;

export type SafeDownloadResult = {
  ok: boolean;
  url: string;
  path: string | null;
  bytes: number;
  sha256: string | null;
  sha256Matched: boolean | null;
  https: boolean;
  hostAllowlisted: boolean;
  contentType: string | null;
  detail: string;
  signatureStatus: "not_checked" | "signed" | "unsigned" | "mismatch" | "unavailable";
};

export type DownloadDeps = {
  fetchToFile?: (input: {
    url: string;
    dest: string;
    maxBytes: number;
    timeoutMs: number;
  }) => Promise<{ ok: boolean; bytes: number; contentType: string | null; detail: string }>;
};

export function evaluateRedirect(
  location: string,
  depth: number,
): { ok: true; url: string } | { ok: false; detail: string } {
  if (!location.startsWith("https://")) return { ok: false, detail: "redirect not HTTPS" };
  if (depth >= 1) return { ok: false, detail: "redirect limit" };
  return { ok: true, url: location };
}

function defaultFetchToFile(input: {
  url: string;
  dest: string;
  maxBytes: number;
  timeoutMs: number;
  depth?: number;
}): Promise<{ ok: boolean; bytes: number; contentType: string | null; detail: string }> {
  const depth = input.depth ?? 0;
  return new Promise((resolve) => {
    const lib = input.url.startsWith("https:") ? https : http;
    const req = lib.get(input.url, { timeout: input.timeoutMs }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const next = res.headers.location;
        const hop = evaluateRedirect(next, depth);
        if (!hop.ok) {
          resolve({ ok: false, bytes: 0, contentType: null, detail: hop.detail });
          return;
        }
        void defaultFetchToFile({ ...input, url: hop.url, depth: depth + 1 }).then(resolve);
        return;
      }
      if (res.statusCode !== 200) {
        resolve({
          ok: false,
          bytes: 0,
          contentType: null,
          detail: `HTTP ${res.statusCode ?? "?"}`,
        });
        return;
      }
      const contentType = String(res.headers["content-type"] ?? "");
      const len = Number(res.headers["content-length"] ?? 0);
      if (len > input.maxBytes) {
        res.destroy();
        resolve({ ok: false, bytes: 0, contentType, detail: `content-length ${len} exceeds limit` });
        return;
      }
      let bytes = 0;
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > input.maxBytes) {
          res.destroy(new Error("size limit"));
        }
      });
      const out = createWriteStream(input.dest);
      pipeline(res, out)
        .then(() => resolve({ ok: true, bytes, contentType, detail: "downloaded" }))
        .catch((err: unknown) =>
          resolve({
            ok: false,
            bytes,
            contentType,
            detail: err instanceof Error ? err.message : "download failed",
          }),
        );
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, bytes: 0, contentType: null, detail: "download timeout" });
    });
    req.on("error", (err) => {
      resolve({ ok: false, bytes: 0, contentType: null, detail: err.message });
    });
  });
}

export async function safeDownload(input: {
  url: string;
  allowedHosts: string[];
  destDir: string;
  fileName: string;
  expectedSha256?: string | null;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  deps?: DownloadDeps;
}): Promise<SafeDownloadResult> {
  const refused = (detail: string, extra?: Partial<SafeDownloadResult>): SafeDownloadResult => ({
    ok: false,
    url: input.url,
    path: null,
    bytes: 0,
    sha256: null,
    sha256Matched: null,
    https: false,
    hostAllowlisted: false,
    contentType: null,
    detail,
    signatureStatus: "not_checked",
    ...extra,
  });

  if (input.signal?.aborted) {
    return refused("download cancelled");
  }

  const gate = assertSafeDownloadUrl(input.url, input.allowedHosts);
  if (!gate.ok) {
    return refused(gate.reason);
  }

  await mkdir(input.destDir, { recursive: true });
  const dest = path.join(input.destDir, input.fileName.replace(/[^\w.\-]+/g, "_"));
  const fetch = input.deps?.fetchToFile ?? defaultFetchToFile;
  const got = await fetch({
    url: input.url,
    dest,
    maxBytes: input.maxBytes ?? DOWNLOAD_MAX_BYTES,
    timeoutMs: input.timeoutMs ?? DOWNLOAD_TIMEOUT_MS,
  });

  if (!got.ok) {
    await rm(dest, { force: true }).catch(() => undefined);
    return {
      ok: false,
      url: input.url,
      path: null,
      bytes: got.bytes,
      sha256: null,
      sha256Matched: null,
      https: true,
      hostAllowlisted: true,
      contentType: got.contentType,
      detail: got.detail,
      signatureStatus: "not_checked",
    };
  }

  // Hash file
  const { readFile } = await import("node:fs/promises");
  const buf = await readFile(dest);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  let sha256Matched: boolean | null = null;
  if (input.expectedSha256) {
    sha256Matched = sha256.toLowerCase() === input.expectedSha256.toLowerCase();
    if (!sha256Matched) {
      await rm(dest, { force: true }).catch(() => undefined);
      return {
        ok: false,
        url: input.url,
        path: null,
        bytes: buf.length,
        sha256,
        sha256Matched: false,
        https: true,
        hostAllowlisted: true,
        contentType: got.contentType,
        detail: "SHA-256 mismatch — install blocked (hash match would not prove publisher trust)",
        signatureStatus: "not_checked",
      };
    }
  }

  if (got.contentType && /text\/html|text\/plain|application\/json|image\//i.test(got.contentType)) {
    await rm(dest, { force: true }).catch(() => undefined);
    return {
      ok: false,
      url: input.url,
      path: null,
      bytes: buf.length,
      sha256,
      sha256Matched,
      https: true,
      hostAllowlisted: true,
      contentType: got.contentType,
      detail: "downloaded non-installer content — blocked and removed",
      signatureStatus: "not_checked",
    };
  }

  return {
    ok: true,
    url: input.url,
    path: dest,
    bytes: buf.length,
    sha256,
    sha256Matched,
    https: true,
    hostAllowlisted: true,
    contentType: got.contentType,
    detail:
      sha256Matched === null
        ? "downloaded (hash unknown — not publisher trust)"
        : "downloaded + sha256 ok (publisher trust still separate)",
    signatureStatus: "not_checked",
  };
}
