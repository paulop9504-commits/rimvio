import { NextResponse } from "next/server";
import { listResources, searchResources, seedMvpResourceCatalog } from "@/lib/resource-pools/catalog";
import { ALL_POOLS, ACTIVE_POOLS, isActivePool, poolLabel, poolPhase } from "@/lib/resource-pools/types";
import type { ResourcePoolKind } from "@/lib/resource-pools/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  const pool = url.searchParams.get("pool") as ResourcePoolKind | null;
  const seed = url.searchParams.get("seed") === "1";
  if (seed) await seedMvpResourceCatalog();

  const resources = q
    ? await searchResources(q)
    : await listResources(pool && isActivePool(pool) ? pool : undefined);

  return NextResponse.json({
    ok: true,
    pools: ALL_POOLS.map((kind) => ({
      kind,
      label: poolLabel(kind),
      phase: poolPhase(kind),
      mvp: isActivePool(kind),
      active: (ACTIVE_POOLS as string[]).includes(kind),
    })),
    resources,
  });
}
