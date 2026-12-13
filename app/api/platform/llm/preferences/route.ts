import { NextResponse } from "next/server";
import { loadLlmPreferences, saveLlmPreferences } from "@/lib/action-platform/llm";
import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const preferences = await loadLlmPreferences();
  return NextResponse.json({ ok: true, preferences });
}

export async function PUT(request: Request) {
  let body: Partial<{
    defaultMode: ModelSelectionMode;
    defaultProvider: LLMProviderId | null;
    defaultModel: string | null;
    preferredSpeed: "fast" | "balanced" | "quality";
    budgetMode: "economy" | "balanced" | "premium";
    autoFallback: boolean;
  }>;
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  const preferences = await saveLlmPreferences(body);
  return NextResponse.json({ ok: true, preferences });
}
