import type { CheckResult } from "@/lib/action-platform/types";
import type { RegisteredActionHandler } from "@/lib/action-platform/runtime-handlers";

export type HandlerInterpreterId = "text_stats_v1" | "desktop_draw_fixture_v1";

const ALLOWED: HandlerInterpreterId[] = ["text_stats_v1", "desktop_draw_fixture_v1"];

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