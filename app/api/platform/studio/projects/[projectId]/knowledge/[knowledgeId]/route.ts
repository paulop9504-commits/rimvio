import { NextResponse } from "next/server";
import {
  approveKnowledge,
  cancelKnowledgeJob,
  loadKnowledgeRecord,
  publishApprovedKnowledge,
  rejectKnowledge,
} from "@/lib/action-platform/knowledge-learning";
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job";
import { summarizeKnowledge } from "@/lib/action-platform/knowledge-learning/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string; knowledgeId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { projectId, knowledgeId } = await params;
  const record = await loadKnowledgeRecord(knowledgeId);
  if (!record || record.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "지식 레코드가 없습니다." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, knowledge: summarizeKnowledge(record, await loadStudioJob(record.id)) });
}

/** Human decisions only: approve → publish is two explicit calls, never chained automatically. */
export async function POST(request: Request, { params }: Params) {
  const { projectId, knowledgeId } = await params;
  const existing = await loadKnowledgeRecord(knowledgeId);
  if (!existing || existing.projectId !== projectId) {
    return NextResponse.json({ ok: false, message: "지식 레코드가 없습니다." }, { status: 404 });
  }

  let body: { action?: string; note?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }

  try {
    if (body.action === "approve") {
      await approveKnowledge({ knowledgeId, note: body.note });
    } else if (body.action === "reject") {
      await rejectKnowledge(knowledgeId, body.note?.trim() || "rejected by user");
    } else if (body.action === "cancel") {
      await cancelKnowledgeJob(knowledgeId);
    } else if (body.action === "publish") {
      const published = await publishApprovedKnowledge({ knowledgeId });
      const record = published.record;
      return NextResponse.json({
        ok: true,
        knowledge: summarizeKnowledge(record, await loadStudioJob(record.id)),
        published: {
          actionId: published.actionId,
          version: published.version,
          registered: published.registered,
          governanceState: published.governanceState,
        },
      });
    } else {
      return NextResponse.json({ ok: false, message: "unknown action" }, { status: 400 });
    }
    const record = await loadKnowledgeRecord(knowledgeId);
    if (!record) return NextResponse.json({ ok: false, message: "지식 레코드가 없습니다." }, { status: 404 });
    return NextResponse.json({ ok: true, knowledge: summarizeKnowledge(record, await loadStudioJob(record.id)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "knowledge control failed";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }
}
