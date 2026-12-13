import { NextResponse } from "next/server";
import { CREATE_RESOURCE_OPTIONS, type UnifiedResourceType } from "@/lib/unified-resource/types";
import { createUnifiedResource, listUnifiedResources } from "@/lib/unified-resource/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const creatorId = url.searchParams.get("creatorId") ?? undefined;
  const type = url.searchParams.get("type") as UnifiedResourceType | null;
  const status = url.searchParams.get("status") as
    | "draft"
    | "configure"
    | "validated"
    | "preview"
    | "published"
    | "archived"
    | null;
  const resources = await listUnifiedResources({
    creatorId,
    type: type ?? undefined,
    status: status ?? undefined,
  });
  return NextResponse.json({ ok: true, resources, options: CREATE_RESOURCE_OPTIONS });
}

export async function POST(request: Request) {
  const body = (await request.json()) as {
    creatorId?: string;
    resourceType?: UnifiedResourceType;
    title?: string;
  };
  if (!body.resourceType) {
    return NextResponse.json({ ok: false, message: "resourceType required" }, { status: 400 });
  }
  const allowed = CREATE_RESOURCE_OPTIONS.some((row) => row.type === body.resourceType);
  if (!allowed) {
    return NextResponse.json({ ok: false, message: "unknown resourceType" }, { status: 400 });
  }
  const resource = await createUnifiedResource({
    creatorId: body.creatorId ?? "guest",
    resourceType: body.resourceType,
    title: body.title,
  });
  return NextResponse.json({ ok: true, resource });
}
