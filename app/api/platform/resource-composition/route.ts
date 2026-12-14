import { NextResponse } from "next/server";
import { discoverHubActions } from "@/lib/action-platform/discovery";
import { searchHubResources } from "@/lib/resource-discovery/search";
import { composeFromDiscovery } from "@/lib/resource-composition/compose";
import { ensurePlanLayout } from "@/lib/resource-composition/graph-editor";
import { validateCompositionPlan } from "@/lib/resource-composition/validate";
import { executeCompositionPlan } from "@/lib/resource-composition/execute";
import type { CompositionPlan } from "@/lib/resource-composition/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { utterance?, plan?, execute?, confirmDestructive?, dryRun?, validateOnly? }
 * Discovery compose and/or validate/execute an edited DAG. Never invents results.
 */
export async function POST(request: Request) {
  let body: {
    utterance?: string;
    plan?: CompositionPlan;
    execute?: boolean;
    confirmDestructive?: boolean;
    dryRun?: boolean;
    validateOnly?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "invalid json" }, { status: 400 });
  }

  let plan: CompositionPlan | null = body.plan ?? null;
  const utterance = body.utterance?.trim() ?? plan?.utterance?.trim() ?? "";

  if (!plan) {
    if (utterance.length < 2) {
      return NextResponse.json({ ok: false, message: "utterance or plan required" }, { status: 400 });
    }
    const resourceDiscovery = await searchHubResources(utterance);
    const actionHits = await discoverHubActions(utterance);
    plan = await composeFromDiscovery({
      utterance,
      actionHits,
      resourceHits: resourceDiscovery.hits,
      discoverySource:
        resourceDiscovery.source === "postgres"
          ? "mixed"
          : actionHits.length
            ? "action_registry"
            : resourceDiscovery.source,
    });
    plan = ensurePlanLayout(plan);
  } else {
    plan = ensurePlanLayout({ ...plan, utterance: plan.utterance || utterance });
  }

  const validation = validateCompositionPlan(plan);

  if (body.validateOnly === true || (body.execute !== true && body.plan && !body.utterance)) {
    return NextResponse.json({
      ok: validation.ok,
      plan,
      validation,
      note: "edited plan validated — no Runtime",
    });
  }

  if (body.execute !== true) {
    return NextResponse.json({
      ok: validation.ok,
      plan,
      validation,
      note: "pass execute:true to run Runtime — product/service steps stay non-invokable",
    });
  }

  if (!validation.ok) {
    return NextResponse.json(
      {
        ok: false,
        plan,
        validation,
        message: `Composition blocked: ${validation.errors.join("; ")}`,
      },
      { status: 400 },
    );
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
