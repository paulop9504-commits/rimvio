/**
 * Hub package: Desktop Interact — Paint drawing.
 * Dry-run default; real mspaint via allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1.
 * Does NOT hardcode into Agent Core — Discovery binds via desktop_drawing Need.
 */
import path from "node:path";
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";
import { platformRoot } from "@/lib/action-platform/store";
import {
  resolvePaintMode,
  runWindowsPaint,
} from "@/lib/action-platform/windows-paint";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const DESKTOP_PAINT_DRAW_ACTION_ID = "desktop.paint-draw";

export function buildDesktopPaintDrawManifest(): ActionManifest {
  return {
    id: DESKTOP_PAINT_DRAW_ACTION_ID,
    name: "데스크톱 그림판 드로잉",
    version: "1.1.0",
    description:
      "데스크톱 Paint Interact Action입니다. 기본은 dry-run SVG이며, 실조작은 allowRealDesktop과 RIMVIO_ALLOW_REAL_DESKTOP=1일 때 mspaint로 BMP를 엽니다.",
    category: "desktop",
    intent: "desktop_drawing",
    role: "interact",
    tags: ["desktop", "paint", "drawing", "interact", "image", "rocket", "mspaint"],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        subject: { type: "string", description: "그릴 대상 (rocket|car|star)" },
        color: { type: "string", description: "주 색상 (red|blue|green|black)" },
        saveLocation: { type: "string", description: "저장 위치 힌트" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "image", "format", "dryRun"],
      properties: {
        accepted: { type: "boolean" },
        image: { type: "string" },
        format: { type: "string" },
        dryRun: { type: "boolean" },
        subject: { type: "string" },
        color: { type: "string" },
        message: { type: "string" },
        imagePath: { type: "string" },
        paintOpened: { type: "boolean" },
        dataMode: { type: "string" },
      },
    },
    preconditions: ["desktop drawing capability available"],
    steps: [{ id: "draw", type: "invoke_registered" }],
    effects: ["image artifact", "paint interact", "bmp or svg"],
    permissions: [
      {
        id: "desktop-interact",
        label: "데스크톱 Interact",
        scope: "desktop.interact",
        risk: "medium",
      },
    ],
    runtimeRequirements: { adapter: "windows-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "dry-run SVG default; real mspaint gated by env",
      testInput: { subject: "rocket", color: "red", saveLocation: "desktop" },
      minRows: 0,
      discoverySynonyms: ["그림판", "로켓", "그려", "paint", "desktop drawing", "바탕화면", "mspaint"],
    },
  };
}

/** Publish + register Runtime handler. */
export async function installDesktopPaintDrawHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildDesktopPaintDrawManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);
  registerActionHandler(DESKTOP_PAINT_DRAW_ACTION_ID, async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const mode = resolvePaintMode({
      dryRun: opts.dryRun,
      allowRealDesktop: opts.allowRealDesktop,
    });
    const workDir = path.join(platformRoot(), "workspace", "paint");
    const result = await runWindowsPaint({
      subject: input.subject,
      color: input.color,
      mode,
      workDir,
    });
    return {
      output: {
        accepted: result.accepted,
        image: result.image,
        format: result.format,
        dryRun: result.dryRun,
        subject: result.subject,
        color: result.color,
        message: result.message,
        imagePath: result.imagePath,
        paintOpened: result.paintOpened,
        dataMode: result.dryRun ? "fixture" : "live",
      },
      logs: [
        `windows-paint mode=${mode} status=${result.status} subject=${result.subject} color=${result.color}`,
      ],
      checks: [
        {
          rule: "runtime_accepted",
          passed: result.accepted,
          detail: result.message,
        },
      ],
    };
  });
  return { actionId: DESKTOP_PAINT_DRAW_ACTION_ID };
}
