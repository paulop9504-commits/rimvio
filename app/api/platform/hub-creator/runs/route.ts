import { readdir } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { platformRoot } from "@/lib/action-platform/store";
import { readEvidence } from "@/lib/action-platform/runtime";
import { readCompositionEvidence } from "@/lib/resource-composition/evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const runs: Array<{
    id: string;
    kind: "action" | "composition";
    status: string;
    actionId: string | null;
    createdAt: string;
  }> = [];

  const evidenceDir = path.join(platformRoot(), "evidence");
  try {
    const files = (await readdir(evidenceDir)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 20);
    for (const file of files) {
      const id = file.replace(/\.json$/, "");
      const row = await readEvidence(id);
      if (!row) continue;
      runs.push({
        id: row.id,
        kind: "action",
        status: row.outcome,
        actionId: row.actionId,
        createdAt: row.createdAt,
      });
    }
  } catch {
    /* empty */
  }

  const compositionDir = path.join(platformRoot(), "composition-evidence");
  try {
    const files = (await readdir(compositionDir)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 12);
    for (const file of files) {
      const id = file.replace(/\.json$/, "");
      const row = await readCompositionEvidence(id);
      if (!row) continue;
      runs.push({
        id: row.id,
        kind: "composition",
        status: row.status,
        actionId: null,
        createdAt: row.createdAt,
      });
    }
  } catch {
    /* empty */
  }

  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return NextResponse.json({
    ok: true,
    runs: runs.slice(0, 30),
    note: "Local ACTION_PLATFORM_ROOT evidence only — no external hub.rimvio.com",
  });
}
