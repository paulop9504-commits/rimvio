import { NextResponse } from "next/server";
import { discoverHubActions } from "@/lib/action-platform/discovery";
import { searchHubResources } from "@/lib/resource-discovery/search";
import { composeFromDiscovery } from "@/lib/resource-composition/compose";
import { validateCompositionPlan } from "@/lib/resource-composition/validate";
import { executeCompositionPlan } from "@/lib/resource-composition/execute";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { utterance, execute?: boolean, confirmDestructive?: boolean }
 * Discovery → Composition (DAG) → optional Runtime. Never invents results.
 */
export async function POST(request: Request) {
  let body: {
    utterance?: string;
    execute?: boolean;
    confirmDestructive?: boolean;
    dryRun?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "invalid json" }, { status: 400 });
  }
  const utterance = body.utterance?.trim() ?? "";
  if (utterance.length < 2) {
    return NextResponse.json({ ok: false, message: "utterance required" }, { status: 400 });
  }

  const resourceDiscovery = await searchHubResources(utterance);
  const actionHits = await discoverHubActions(utterance);
  const plan = await composeFromDiscovery({
    utterance,
    actionHits,
    resourceHits: resourceDiscovery.hits,
    discoverySource:
      resourceDiscovery.source === "postgres" ? "mixed" : actionHits.length ? "action_registry" : resourceDiscovery.source,
  });
  const validation = validateCompositionPlan(plan);

  if (body.execute !== true) {
    return NextResponse.json({
      ok: validation.ok,
      plan,
      validation,
      discovery: { source: resourceDiscovery.source, hitCount: resourceDiscovery.hits.length },
      note: "pass execute:true to run Runtime — product/service steps stay non-invokable",
    });
  }

  const ran = await executeCompositionPlan(plan, {
    allowActionExecute: true,
    confirmDestructive: body.confirmDestructive === true,
    dryRun: body.dryRun,
  });

  return NextResponse.json({
    ok: !ran.blocked,
    plan: ran.plan,
    validation: { ok: ran.validationOk, errors: ran.validationErrors },
    evidenceId: ran.evidence.id,
    evidence: ran.evidence,
    executions: ran.executions,
    artifacts: ran.artifacts,
    message: ran.message,
  });
}
