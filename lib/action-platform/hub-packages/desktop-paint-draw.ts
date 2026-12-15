/**
 * Hub package: Desktop Interact — Paint drawing.
 * Dry-run default; real = external mspaint + UI Interact Adapter (Phase 2.2).
 * Gates: allowRealDesktop + RIMVIO_ALLOW_REAL_DESKTOP=1.
 * Does NOT hardcode into Agent Core — Discovery binds via desktop_drawing Need.
 */
import path from "node:path";
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";
import { platformRoot } from "@/lib/action-platform/store";
import {
  isBakedPaintSubject,
  normalizePaintSubject,
  resolvePaintMode,
  runWindowsPaint,
} from "@/lib/action-platform/windows-paint";
import { verifyPaintBmpArtifact } from "@/lib/action-platform/windows-ui-interact";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const DESKTOP_PAINT_DRAW_ACTION_ID = "desktop.paint-draw";

export function buildDesktopPaintDrawManifest(): ActionManifest {
  return {
    id: DESKTOP_PAINT_DRAW_ACTION_ID,
    name: "데스크톱 그림판 드로잉",
    version: "1.2.0",
    description:
      "데스크톱 Paint Interact Action입니다. 기본은 dry-run SVG이며, 실조작은 allowRealDesktop과 RIMVIO_ALLOW_REAL_DESKTOP=1일 때 외부 mspaint + UI Interact 스트로크 + Evidence BMP 검증입니다.",
    category: "desktop",
    intent: "desktop_drawing",
    role: "interact",
    tags: ["desktop", "paint", "drawing", "interact", "image", "rocket", "mspaint", "ui-automation"],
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
        uiInteracted: { type: "boolean" },
        dataMode: { type: "string" },
      },
    },
    preconditions: ["desktop drawing capability available"],
    steps: [{ id: "draw", type: "invoke_registered" }],
    effects: ["image artifact", "paint ui interact", "bmp or svg"],
    permissions: [
      {
        id: "desktop-interact",
        label: "데스크톱 Interact",
        scope: "desktop.interact",
        risk: "medium",
        // Desktop Companion shows approveDesktopPaintOp; Agent dry-run needs no confirmDestructive.
      },
    ],
    platforms: ["windows"],
    runtimeRequirements: { adapter: "windows-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    executionPolicy: {
      idempotency: "non_idempotent",
      retryPolicy: "user_approval_required",
      sideEffectLevel: "local",
      executionGuarantee: "at_most_once",
      timeoutMs: 180_000,
    },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "dry-run SVG default; real mspaint+UI gated by env",
      testInput: { subject: "rocket", color: "red", saveLocation: "desktop" },
      minRows: 0,
      discoverySynonyms: ["그림판", "paint", "mspaint", "microsoft paint", "desktop paint", "윈도우 그림판"],
    },
  };
}

let paintHandlerReady: Promise<{ actionId: string }> | null = null;

/** The web Agent route must register this handler once. Discovery alone does not execute it. */
export function ensureDesktopPaintHandler(): Promise<{ actionId: string }> {
  paintHandlerReady ??= installDesktopPaintDrawHubPackage().catch((error: unknown) => {
    paintHandlerReady = null;
    throw error;
  });
  return paintHandlerReady;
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
    const requested = normalizePaintSubject(input.subject);
    const creatorLabel =
      requested === "spaceship" ? "우주선" : requested === "building" ? "건물" : requested === "shape" ? "도형" : requested;
    if (requested && !isBakedPaintSubject(requested)) {
      return {
        output: {
          accepted: false,
          image: "",
          format: "bmp",
          dryRun: opts.dryRun !== false,
          subject: requested,
          color: input.color ?? null,
          message: `${creatorLabel} 획은 등록된 계획에만 있습니다. 일반 그림 액션은 그리지 않았습니다.`,
          imagePath: null,
          paintOpened: false,
          uiInteracted: false,
          dataMode: "fixture",
        },
        logs: [`desktop.paint-draw skipped ${requested} — creator plan required`],
        checks: [
          {
            rule: "runtime_accepted",
            passed: false,
            detail: `${requested} strokes live on desktop.paint.draw_${requested}`,
          },
        ],
      };
    }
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

    const checks: Array<{ rule: "runtime_accepted" | "output_schema" | "file_exists"; passed: boolean; detail: string }> = [
      {
        rule: "runtime_accepted",
        passed: result.accepted,
        detail: result.message,
      },
    ];

    if (!result.dryRun && result.imagePath) {
      const verified = await verifyPaintBmpArtifact(result.imagePath);
      checks.push({
        rule: "file_exists",
        passed: verified.ok,
        detail: verified.detail,
      });
      checks.push({
        rule: "runtime_accepted",
        passed: result.uiInteracted === true && result.paintOpened === true,
        detail: result.uiInteracted
          ? "uiInteracted + paintOpened"
          : "real paint requires UI Interact (not open-only BMP)",
      });
    }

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
        uiInteracted: result.uiInteracted,
        // live only when real OS path accepted with UI
        dataMode:
          result.dryRun
            ? "fixture"
            : result.accepted && result.paintOpened && result.uiInteracted
              ? "live"
              : "fixture",
      },
      logs: [
        `windows-paint mode=${mode} status=${result.status} subject=${result.subject} color=${result.color} ui=${result.uiInteracted}`,
      ],
      checks,
    };
  });
  return { actionId: DESKTOP_PAINT_DRAW_ACTION_ID };
}
