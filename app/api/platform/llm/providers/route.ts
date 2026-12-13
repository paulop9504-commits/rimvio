import { NextResponse } from "next/server";
import {
  clearProviderKey,
  listAvailableModels,
  listProviderKeyStatuses,
  listRegistryModels,
  PROVIDER_META,
  setProviderKey,
  validateProvider,
} from "@/lib/action-platform/llm";
import type { LLMProviderId } from "@/lib/action-platform/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const statuses = await listProviderKeyStatuses();
  const models = listRegistryModels();
  const available = await listAvailableModels();
  return NextResponse.json({
    ok: true,
    providers: (Object.keys(PROVIDER_META) as LLMProviderId[]).map((id) => ({
      id,
      name: PROVIDER_META[id].name,
      envKeys: PROVIDER_META[id].envKeys,
      status: statuses.find((row) => row.provider === id),
      models: models.filter((model) => model.provider === id),
    })),
    availableModels: available.filter((model) => model.enabled),
  });
}

export async function POST(request: Request) {
  let body: { provider?: LLMProviderId; apiKey?: string; action?: "set" | "clear" | "test" };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.provider || !PROVIDER_META[body.provider]) {
    return NextResponse.json({ ok: false, message: "unknown provider" }, { status: 400 });
  }
  try {
    if (body.action === "clear") {
      await clearProviderKey(body.provider);
      return NextResponse.json({ ok: true, message: "cleared store key (env keys unchanged)" });
    }
    if (body.action === "test") {
      const result = await validateProvider(body.provider);
      return NextResponse.json({ ok: result.ok, result });
    }
    if (!body.apiKey?.trim()) {
      return NextResponse.json({ ok: false, message: "apiKey required" }, { status: 400 });
    }
    await setProviderKey(body.provider, body.apiKey);
    const result = await validateProvider(body.provider);
    return NextResponse.json({
      ok: result.ok,
      message: result.ok ? "key saved + connection ok" : `key saved but connection failed: ${result.message}`,
      result,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "provider error" },
      { status: 400 },
    );
  }
}
