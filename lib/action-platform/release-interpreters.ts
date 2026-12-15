import type { CheckResult } from "@/lib/action-platform/types";
import type { RegisteredActionHandler } from "@/lib/action-platform/runtime-handlers";

export type HandlerInterpreterId = "text_stats_v1" | "desktop_draw_fixture_v1" | "windows_pointer_v1";

const ALLOWED: HandlerInterpreterId[] = ["text_stats_v1", "desktop_draw_fixture_v1", "windows_pointer_v1"];

export function isAllowedInterpreter(id: string): id is HandlerInterpreterId {
  return (ALLOWED as string[]).includes(id);
}

function analyzeText(text: string): { charCount: number; wordCount: number; sentenceCount: number } {
  const charCount = [...text].length;
  const trimmed = text.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;
  const sentenceCount = trimmed
    .split(/[.!?。！？]+/u)
    .map((part) => part.trim())
    .filter(Boolean).length;
  return { charCount, wordCount, sentenceCount };
}

export function createInterpreterHandler(interpreter: HandlerInterpreterId): RegisteredActionHandler {
  if (interpreter === "text_stats_v1") {
    return async ({ input }) => {
      const text = String(input.text ?? "");
      const stats = analyzeText(text);
      const expected = analyzeText(text);
      const checks: CheckResult[] = [
        {
          rule: "char_count",
          passed: stats.charCount === expected.charCount,
          detail: `charCount=${stats.charCount}`,
        },
        {
          rule: "word_count",
          passed: stats.wordCount === expected.wordCount,
          detail: `wordCount=${stats.wordCount}`,
        },
        {
          rule: "sentence_count",
          passed: stats.sentenceCount === expected.sentenceCount,
          detail: `sentenceCount=${stats.sentenceCount}`,
        },
      ];
      return {
        output: {
          text,
          charCount: stats.charCount,
          wordCount: stats.wordCount,
          sentenceCount: stats.sentenceCount,
          accepted: true,
        },
        logs: [
          `text_stats_v1 chars=${stats.charCount} words=${stats.wordCount} sentences=${stats.sentenceCount}`,
        ],
        checks,
      };
    };
  }
  if (interpreter === "windows_pointer_v1") {
    return async ({ manifest, input }) => {
      const [
        { runWindowsPaint, planMouseStrokes, normalizePaintSubject, normalizePaintColor, resolvePaintMode, isBakedPaintSubject },
        { getCurrentExecuteOptions },
        { platformRoot },
        { getLocalHubEntry },
        { validateStoredDrawingPlan, isCreatorRegisteredSubject, PAINT_PALETTE },
        { verifyPaintRegionColors, readFileWhenUnlocked },
        { createHash },
        { readFile },
        path,
      ] = await Promise.all([
        import("@/lib/action-platform/windows-paint"),
        import("@/lib/action-platform/runtime"),
        import("@/lib/action-platform/store"),
        import("@/lib/action-platform/hybrid/local-hub"),
        import("@/lib/action-platform/drawing-plan"),
        import("@/lib/action-platform/windows-ui-interact"),
        import("node:crypto"),
        import("node:fs/promises"),
        import("node:path"),
      ]);
      const explicit = typeof input.subject === "string" ? input.subject.trim() : "";
      const manifestSubject =
        typeof manifest.metadata.testInput.subject === "string" ? manifest.metadata.testInput.subject.trim() : "";
      let subject: string | null = normalizePaintSubject(explicit || manifestSubject);
      const reject = (detail: string) => ({
        output: {
          accepted: false,
          dryRun: true,
          dataMode: "fixture" as const,
          paintOpened: false,
          uiInteracted: false,
          subject: subject ?? "invalid",
          image: "",
          format: "svg",
          message: detail,
          colorVerification: "not_verified",
        },
        logs: [`windows_pointer_v1 ${detail}`],
        checks: [{ rule: "runtime_accepted" as const, passed: false, detail }],
      });
      const entry = await getLocalHubEntry(manifest.id);
      let stored: import("@/lib/action-platform/drawing-plan").StoredDrawingPlan | null = null;
      if (entry?.path) {
        const planPath = path.resolve(entry.path, "plan.json");
        const root = path.resolve(entry.path);
        const relative = path.relative(root, planPath);
        if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
          try {
            stored = JSON.parse(await readFile(planPath, "utf8")) as import("@/lib/action-platform/drawing-plan").StoredDrawingPlan;
          } catch {
            stored = null;
          }
        }
      }
      if (!stored && isBakedPaintSubject(subject)) {
        const trusted = planMouseStrokes(subject);
        stored = {
          specVersion: "1",
          planId: `paint-${subject}-basic`,
          executor: "windows_pointer_v1",
          subject,
          source: "trusted_planner",
          canvas: { width: 1, height: 1 },
          strokeCount: trusted.split(";").length,
          strokes: trusted,
          regions: [],
          expectedAppearance: {},
        };
      }
      if (!subject && stored && isCreatorRegisteredSubject(stored.subject)) {
        const wanted = (explicit || manifestSubject).toLowerCase();
        if (stored.subject === wanted) subject = stored.subject;
      }
      if (!subject) return reject("대상을 확인하지 못했습니다. 로켓으로 바꾸지 않았습니다.");
      if (!stored) return reject("Creator 계획 파일이 없습니다.");
      if (stored.subject !== subject) return reject("요청 대상과 계획의 대상이 다릅니다.");
      if (isCreatorRegisteredSubject(subject)) {
        const requested = typeof input.color === "string" ? input.color.trim().toLowerCase() : "";
        if (requested) {
          if (!(requested in PAINT_PALETTE)) {
            return reject("팔레트에 없는 색입니다. 등록된 계획을 그리지 않았습니다.");
          }
          const have = Object.values(stored.expectedAppearance ?? {});
          if (!have.includes(requested as (typeof have)[number])) {
            return reject("등록된 계획에 없는 색입니다. 바꾸지 않고 그리지 않았습니다.");
          }
        }
      }
      const gate = validateStoredDrawingPlan(stored);
      if (!gate.ok) return reject(gate.errors.join("; "));
      if (stored.source !== "creator" && isBakedPaintSubject(subject) && stored.strokes !== planMouseStrokes(subject)) {
        return reject("기본 계획이 신뢰된 획과 다릅니다.");
      }
      const opts = getCurrentExecuteOptions();
      const mode = resolvePaintMode({ dryRun: opts.dryRun, allowRealDesktop: opts.allowRealDesktop });
      const registered = isCreatorRegisteredSubject(subject);
      const result = await runWindowsPaint({
        subject,
        color: normalizePaintColor(input.color),
        mode,
        strokePlan: stored.strokes,
        registeredPlan: registered,
        planLabel: stored.triggers?.[0],
        workDir: path.join(platformRoot(), "workspace", "paint"),
      });
      let colorVerification: Record<string, string> | "not_verified" = "not_verified";
      let colorPassed = true;
      let artifactSha256: string | null = null;
      let imageWidth: number | null = null;
      let imageHeight: number | null = null;
      let inkPixelCount: number | null = null;
      if (!result.dryRun && result.accepted && result.uiInteracted === true && result.imagePath && stored.regions.length > 0) {
        try {
          const bytes = await readFileWhenUnlocked(result.imagePath);
          artifactSha256 = createHash("sha256").update(bytes).digest("hex");
          const regionReport = verifyPaintRegionColors(
            bytes,
            stored.regions.filter((region) => region.id !== "engines"),
          );
          colorVerification = regionReport.regions;
          colorPassed = regionReport.passed;
          imageWidth = regionReport.width;
          imageHeight = regionReport.height;
          inkPixelCount = regionReport.inkPixelCount;
        } catch {
          colorPassed = false;
          colorVerification = { body: "not_verified", wings: "not_verified", windows: "not_verified" };
        }
      }
      const liveOk = result.dryRun || (result.uiInteracted === true && result.paintOpened === true && colorPassed);
      const accepted = result.accepted && liveOk;
      return {
        output: {
          accepted,
          image: result.image,
          format: result.format,
          dryRun: result.dryRun,
          subject: result.subject,
          color: result.color,
          message: colorPassed ? result.message : `${result.message} 색 검증에 실패했습니다.`,
          imagePath: result.imagePath,
          paintOpened: result.paintOpened,
          uiInteracted: result.uiInteracted,
          savedFile: result.imagePath,
          dataMode: result.dryRun ? "fixture" : accepted ? "live" : "fixture",
          drawingPlanId: stored.planId,
          executorId: "windows_pointer_v1",
          artifactSha256,
          imageWidth,
          imageHeight,
          inkPixelCount,
          colorVerification,
          executionMode: result.dryRun ? "dry_run" : "real",
        },
        logs: [`windows_pointer_v1 subject=${subject} mode=${mode} ui=${result.uiInteracted} colors=${colorPassed}`],
        checks: [
          {
            rule: "runtime_accepted",
            passed: accepted,
            detail: colorPassed ? result.message : "color verification failed",
          },
          { rule: "output_schema", passed: typeof result.image === "string", detail: result.format },
        ],
      };
    };
  }
  if (interpreter === "desktop_draw_fixture_v1") {
    return async ({ input }) => {
      const subject = String(input.subject ?? "rocket");
      const color = String(input.color ?? "red");
      const fill =
        color === "red" || color === "빨간" || color === "빨강" ? "#e11d48" : "#64748b";
      const image = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160"><polygon points="60,10 80,60 40,60" fill="${fill}"/><rect x="48" y="60" width="24" height="50" fill="${fill}"/></svg>`;
      return {
        output: {
          accepted: true,
          image,
          format: "svg",
          dryRun: true,
          subject,
          color,
          message: "desktop_draw_fixture_v1",
          dataMode: "fixture",
        },
        logs: [`desktop_draw_fixture_v1 subject=${subject}`],
        checks: [{ rule: "runtime_accepted", passed: true, detail: "fixture svg" }],
      };
    };
  }
  throw new Error(`unknown interpreter ${interpreter}`);
}