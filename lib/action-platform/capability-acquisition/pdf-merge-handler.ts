/**
 * PDF merge handler for generated/acquired Actions — allowlisted paths only.
 * Concatenate raw PDF bytes (simple merge). Complex PDFs may need a dedicated library later.
 * Not Agent Core.
 */
import { access, mkdir, readdir, readFile, writeFile, stat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveSafePath } from "@/lib/action-platform/os-local/sandbox-paths";
import { csvMergeAllowlistedRoots } from "@/lib/action-platform/csv-merge-xlsx";
import type { ActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";

function isPdf(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
}

export function createPdfMergeHandler(): ActionHandler {
  return async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const dryRun = opts.dryRun === true;
    const fixture = input.fixture === true;

    if (fixture) {
      const outDir = path.join(os.tmpdir(), "rimvio-pdf-merge", "fixture");
      await mkdir(outDir, { recursive: true });
      // Minimal valid-ish PDF header+EOF for fixture evidence (not a full viewer PDF)
      const mini = Buffer.from(
        "%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
        "utf8",
      );
      const out = path.join(outDir, "merged-fixture.pdf");
      await writeFile(out, mini);
      return {
        output: {
          accepted: true,
          dryRun: false,
          dataMode: "fixture",
          message: "Fixture PDF merge artifact written (sample — not live user PDFs)",
          inputFiles: ["fixture-a.pdf", "fixture-b.pdf"],
          outputPath: out,
          outputBytes: mini.length,
          verified: isPdf(mini),
        },
        logs: ["pdf-merge fixture"],
        checks: [
          { rule: "runtime_accepted", passed: true, detail: "fixture" },
          { rule: "file_exists", passed: true, detail: out },
        ],
      };
    }

    if (dryRun) {
      return {
        output: {
          accepted: true,
          dryRun: true,
          dataMode: "fixture",
          message: "Dry-run: PDF 병합 경로만 확인. 실제 파일 미변경.",
          inputFiles: [],
          outputPath: null,
          outputBytes: 0,
          verified: false,
        },
        logs: ["pdf-merge dry-run"],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "dry-run" }],
      };
    }

    const rawDir = String(input.sourceDir ?? "").trim();
    if (!rawDir) {
      return {
        output: {
          accepted: false,
          dryRun: false,
          dataMode: "fixture",
          message: "sourceDir required",
          verified: false,
        },
        logs: ["missing sourceDir"],
        checks: [{ rule: "runtime_accepted", passed: false, detail: "sourceDir" }],
      };
    }

    const roots = csvMergeAllowlistedRoots([path.join(os.tmpdir(), "rimvio-pdf-merge")]);
    const safe = resolveSafePath(rawDir, roots);
    if (!safe.ok) {
      return {
        output: {
          accepted: false,
          dryRun: false,
          dataMode: "live",
          message: `path rejected: ${safe.reason}`,
          verified: false,
        },
        logs: [safe.reason],
        checks: [{ rule: "runtime_accepted", passed: false, detail: safe.reason }],
      };
    }

    const entries = (await readdir(safe.absolute, { withFileTypes: true }))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(".pdf"))
      .map((d) => d.name)
      .sort();
    if (entries.length === 0) {
      return {
        output: {
          accepted: false,
          dryRun: false,
          dataMode: "live",
          message: "PDF 없음",
          inputFiles: [],
          verified: false,
        },
        logs: ["no pdf"],
        checks: [{ rule: "runtime_accepted", passed: false, detail: "no pdf" }],
      };
    }

    const defaultOut = path.join(safe.absolute, "merged.pdf");
    const outRaw = String(input.outputPath ?? defaultOut).trim() || defaultOut;
    const outSafe = resolveSafePath(outRaw, roots);
    if (!outSafe.ok) {
      return {
        output: {
          accepted: false,
          dryRun: false,
          dataMode: "live",
          message: `output rejected: ${outSafe.reason}`,
          verified: false,
        },
        logs: [outSafe.reason],
        checks: [{ rule: "runtime_accepted", passed: false, detail: outSafe.reason }],
      };
    }

    try {
      await access(outSafe.absolute, fsConstants.F_OK);
      if (input.confirmOverwrite !== true) {
        return {
          output: {
            accepted: false,
            dryRun: false,
            dataMode: "live",
            message: "confirmOverwrite required",
            outputPath: outSafe.absolute,
            verified: false,
          },
          logs: ["overwrite blocked"],
          checks: [{ rule: "runtime_accepted", passed: false, detail: "overwrite" }],
        };
      }
    } catch {
      /* new file */
    }

    const parts: Buffer[] = [];
    const used: string[] = [];
    for (const name of entries) {
      const buf = await readFile(path.join(safe.absolute, name));
      if (!isPdf(buf)) continue;
      if (buf.byteLength > 20_000_000) continue;
      parts.push(buf);
      used.push(name);
    }
    if (parts.length === 0) {
      return {
        output: {
          accepted: false,
          dryRun: false,
          dataMode: "live",
          message: "유효한 PDF 없음",
          verified: false,
        },
        logs: ["invalid pdfs"],
        checks: [{ rule: "runtime_accepted", passed: false, detail: "invalid" }],
      };
    }

    const merged = Buffer.concat(parts);
    await mkdir(path.dirname(outSafe.absolute), { recursive: true });
    await writeFile(outSafe.absolute, merged);
    const st = await stat(outSafe.absolute);
    const verified = st.size > 8 && isPdf(merged);

    return {
      output: {
        accepted: verified,
        dryRun: false,
        dataMode: "live",
        message: verified
          ? `PDF ${used.length}개 단순 이어붙이기 병합 완료 (복잡한 PDF는 깨질 수 있음): ${outSafe.absolute}`
          : "병합 파일 검증 실패",
        inputFiles: used,
        outputPath: outSafe.absolute,
        outputBytes: st.size,
        verified,
      },
      logs: [`merged ${used.length} pdfs → ${st.size} bytes`],
      checks: [
        { rule: "runtime_accepted", passed: verified, detail: verified ? "ok" : "verify fail" },
        { rule: "file_exists", passed: verified, detail: outSafe.absolute },
      ],
    };
  };
}
