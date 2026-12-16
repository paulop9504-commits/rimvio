import { NextResponse } from "next/server";
import { listExecutableActions } from "@/lib/action-platform/registry";
import {
  distributionAllowed,
  GOVERNANCE_TRANSITIONS,
  listGovernanceForAction,
  loadGovernanceRecord,
  saveGovernanceRecord,
  transitionGovernance,
  type GovernanceState,
} from "@/lib/action-platform/action-trust";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const STATES: readonly GovernanceState[] = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "RESTRICTED",
  "SUSPENDED",
  "DEPRECATED",
  "REJECTED",
];

/**
 * Governance overview for executable Actions. `trust.score` is a quality indicator and
 * `safetyCertificate` is always false — the security verdict is reported separately.
 */
export async function GET() {
  const actions = await listExecutableActions();
  const rows = await Promise.all(
    actions.map(async (manifest) => {
      const records = await listGovernanceForAction(manifest.id);
      const latest = records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
      return {
        actionId: manifest.id,
        name: manifest.name,
        version: latest?.version ?? manifest.version,
        governed: Boolean(latest),
        state: latest?.state ?? null,
        allowedNext: latest ? GOVERNANCE_TRANSITIONS[latest.state] : [],
        distribution: latest ? distributionAllowed(latest) : null,
        securityVerdict: latest?.security?.verdict ?? null,
        securityFindings: latest?.security?.findings.length ?? 0,
        trustScore: latest?.trust?.score ?? null,
        safetyCertificate: false as const,
        trustReasons: latest?.trust?.reasons ?? [],
        quality: latest?.trust?.quality ?? null,
        analytics: latest
          ? {
              mockRuns: latest.analytics.mockRuns,
              realRuns: latest.analytics.realRuns,
              realSuccesses: latest.analytics.realSuccesses,
              sampleSize: latest.analytics.sampleSize,
            }
          : null,
        incidents: latest?.incidents.length ?? 0,
        history: latest?.stateHistory ?? [],
      };
    }),
  );
  return NextResponse.json({ ok: true, actions: rows });
}

/** Human governance decision. Invalid transitions are rejected by the engine. */
export async function POST(request: Request) {
  let body: { actionId?: string; version?: string; next?: string; reason?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  if (!body.actionId || !body.version || !body.next || !STATES.includes(body.next as GovernanceState)) {
    return NextResponse.json({ ok: false, message: "actionId, version, next 가 필요합니다." }, { status: 400 });
  }
  if (!body.reason?.trim()) {
    return NextResponse.json({ ok: false, message: "사유가 필요합니다." }, { status: 400 });
  }
  const record = await loadGovernanceRecord(body.actionId, body.version);
  if (!record) return NextResponse.json({ ok: false, message: "거버넌스 기록이 없습니다." }, { status: 404 });
  try {
    const next = transitionGovernance({
      record,
      next: body.next as GovernanceState,
      reason: body.reason.trim().slice(0, 500),
      actor: "studio-user",
    });
    await saveGovernanceRecord(next);
    return NextResponse.json({ ok: true, state: next.state, distribution: distributionAllowed(next) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "governance transition failed";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
