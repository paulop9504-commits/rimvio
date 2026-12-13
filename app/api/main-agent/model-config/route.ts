import { NextResponse } from "next/server";
import {
  listMainAgentModelsForPicker,
  readMainAgentLlmAvailability,
  readMainAgentLlmEnv,
  resolveMainAgentModel,
} from "@/lib/main-agent";

export const runtime = "nodejs";

export async function GET() {
  const availability = readMainAgentLlmAvailability();
  const env = readMainAgentLlmEnv();
  const active = resolveMainAgentModel();
  const models = listMainAgentModelsForPicker({
    openai: availability.openai,
    gemini: availability.gemini,
  });

  return NextResponse.json({
    ok: true,
    data: {
      role: "main",
      activeModelId: active.id,
      activeProvider: active.provider,
      providerOverride: env.providerOverride,
      modelIdOverride: env.modelIdOverride,
      availability,
      models: models.map((m) => ({
        id: m.id,
        label: m.label,
        provider: m.provider,
        recommended: m.recommended ?? false,
      })),
    },
  });
}
