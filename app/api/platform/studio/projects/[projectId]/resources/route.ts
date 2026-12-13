import { NextResponse } from "next/server";
import {
  attachProjectResource,
  detachProjectResource,
  listAttachedResources,
  readProjectResourceManifest,
  recordResourceUsage,
} from "@/lib/resource-pools/project-refs";
import type { ResourcePoolKind } from "@/lib/resource-pools/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const manifest = await readProjectResourceManifest(projectId);
  const attached = await listAttachedResources(projectId);
  return NextResponse.json({ ok: true, manifest, attached });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  let body: { pool?: ResourcePoolKind; id?: string; version?: string; op?: "attach" | "detach" };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.pool || !body.id || !body.version) {
    return NextResponse.json({ ok: false, message: "pool, id, version 필요" }, { status: 400 });
  }
  const ref = { pool: body.pool, id: body.id, version: body.version };
  try {
    if (body.op === "detach") {
      const manifest = await detachProjectResource(projectId, ref);
      return NextResponse.json({ ok: true, manifest });
    }
    const result = await attachProjectResource(projectId, ref);
    await recordResourceUsage(ref, projectId);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { ok: false, message: error instanceof Error ? error.message : "resource op failed" },
      { status: 400 },
    );
  }
}
