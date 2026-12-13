import { NextResponse } from "next/server";
import { listActions } from "@/lib/action-platform/registry";
import { usageStats } from "@/lib/action-platform/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const actions = await listActions();
  const cards = await Promise.all(
    actions.map(async (action) => ({
      id: action.id,
      name: action.name,
      version: action.version,
      description: action.description,
      category: action.category,
      intent: action.intent,
      creatorId: action.metadata.creatorId,
      dataMode: action.metadata.dataMode,
      fixtureReason: action.metadata.fixtureReason ?? null,
      stats: await usageStats(action.id),
    })),
  );
  return NextResponse.json({ ok: true, actions: cards });
}
