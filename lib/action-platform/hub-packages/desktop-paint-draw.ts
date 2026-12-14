/**
 * Hub package: Desktop Interact — Paint-style drawing (fixture / dry-run).
 * Does NOT hardcode into Agent Core. Discovery binds via desktop_drawing Need + tags.
 * Real OS Paint automation is out of scope until a Desktop Runtime allowlist ships.
 */
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const DESKTOP_PAINT_DRAW_ACTION_ID = "desktop.paint-draw";

export function buildDesktopPaintDrawManifest(): ActionManifest {
  return {
    id: DESKTOP_PAINT_DRAW_ACTION_ID,
    name: "데스크톱 드로잉 (Paint 스타일 fixture)",
    version: "1.0.0",
    description:
      "데스크톱 드로잉 능력을 fixture SVG로 시뮬레이션합니다. 실제 그림판 OS 조작이 아니며, Hub에 등록된 Interact Action입니다.",
    category: "desktop",
    intent: "desktop_drawing",
    role: "interact",
    tags: ["desktop", "paint", "drawing", "interact", "image", "rocket", "fixture"],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        subject: { type: "string", description: "그릴 대상 (예: rocket)" },
        color: { type: "string", description: "주 색상" },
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
        dataMode: { type: "string" },
      },
    },
    preconditions: ["desktop drawing capability available"],
    steps: [{ id: "draw", type: "invoke_registered" }],
    effects: ["image artifact", "svg drawing", "desktop interact dry-run"],
    permissions: [
      {
        id: "desktop-interact",
        label: "데스크톱 Interact (dry-run)",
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
      fixtureReason: "SVG dry-run — not real Microsoft Paint automation",
      testInput: { subject: "rocket", color: "red", saveLocation: "desktop" },
      minRows: 0,
      discoverySynonyms: ["그림판", "로켓", "그려", "paint", "desktop drawing", "바탕화면"],
    },
  };
}

function rocketSvg(color: string, subject: string): string {
  const fill = /^#?[0-9a-f]{3,8}$/i.test(color)
    ? color.startsWith("#")
      ? color
      : `#${color}`
    : color === "red" || color === "빨간" || color === "빨강"
      ? "#e11d48"
      : "#64748b";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320" viewBox="0 0 240 320">
  <title>${subject || "rocket"} dry-run</title>
  <rect width="240" height="320" fill="#0f172a"/>
  <polygon points="120,24 160,120 80,120" fill="${fill}"/>
  <rect x="95" y="120" width="50" height="100" fill="${fill}"/>
  <circle cx="120" cy="150" r="14" fill="#e2e8f0"/>
  <polygon points="80,220 95,180 95,220" fill="#f97316"/>
  <polygon points="160,220 145,180 145,220" fill="#f97316"/>
  <text x="120" y="300" text-anchor="middle" fill="#94a3b8" font-size="12">Hub desktop.paint-draw fixture</text>
</svg>`;
}

/** Publish + register Runtime handler (allowlisted interpreter). */
export async function installDesktopPaintDrawHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildDesktopPaintDrawManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);
  registerActionHandler(DESKTOP_PAINT_DRAW_ACTION_ID, async ({ input }) => {
    const subject = String(input.subject ?? "rocket");
    const color = String(input.color ?? "red");
    const svg = rocketSvg(color, subject);
    return {
      output: {
        accepted: true,
        image: svg,
        format: "svg",
        dryRun: true,
        subject,
        color,
        message:
          "데스크톱 드로잉 fixture 완료 (실제 그림판 OS 조작 아님). Hub Action desktop.paint-draw.",
        dataMode: "fixture",
      },
      logs: [`desktop_draw_fixture_v1 subject=${subject} color=${color} bytes=${svg.length}`],
      checks: [{ rule: "runtime_accepted", passed: true, detail: "fixture svg produced" }],
    };
  });
  return { actionId: DESKTOP_PAINT_DRAW_ACTION_ID };
}
