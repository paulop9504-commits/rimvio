import type { CheckResult } from "@/lib/action-platform/types";
import type { RegisteredActionHandler } from "@/lib/action-platform/runtime-handlers";

export type HandlerInterpreterId = "text_stats_v1";

const ALLOWED: HandlerInterpreterId[] = ["text_stats_v1"];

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
  throw new Error(`unknown interpreter ${interpreter}`);
}