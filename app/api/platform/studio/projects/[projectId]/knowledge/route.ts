import { NextResponse } from "next/server";
import { getProject } from "@/lib/action-platform/studio";
import { listExecutableActions } from "@/lib/action-platform/registry";
import {
  createKnowledgeRecord,
  ingestKnowledgeInput,
  listKnowledgeForProject,
  type KnowledgeSourceKind,
} from "@/lib/action-platform/knowledge-learning";
import { loadStudioJob } from "@/lib/action-platform/coding-agent/async-job";
import { summarizeKnowledge } from "@/lib/action-platform/knowledge-learning/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Enqueue only — extraction / generation / testing run on the Studio job worker. */
export const maxDuration = 30;

type Params = { params: Promise<{ projectId: string }> };

const SOURCE_KINDS: readonly KnowledgeSourceKind[] = [
  "nl_description",
  "document",
  "code",
  "sample_data",
  "past_action_run",
  "step_demo",
];

export async function GET(_request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });
  const records = await listKnowledgeForProject(projectId);
  const rows = await Promise.all(
    records.map(async (record) => summarizeKnowledge(record, await loadStudioJob(record.id))),
  );
  return NextResponse.json({ ok: true, knowledge: rows });
}

export async function POST(request: Request, { params }: Params) {
  const { projectId } = await params;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ ok: false, message: "프로젝트가 없습니다." }, { status: 404 });

  let body: {
    title?: string;
    inputs?: Array<{ kind?: string; title?: string; body?: string; sample?: Record<string, unknown> | null }>;
    allowRealRuntimeTest?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, message: "JSON이 아닙니다." }, { status: 400 });
  }
  const rawInputs = Array.isArray(body.inputs) ? body.inputs : [];
  const inputs = rawInputs
    .filter((item) => item && typeof item.body === "string" && item.body.trim())
    .map((item) =>
      ingestKnowledgeInput({
        projectId,
        kind: SOURCE_KINDS.includes(item.kind as KnowledgeSourceKind)
          ? (item.kind as KnowledgeSourceKind)
          : "nl_description",
        title: item.title?.trim() || body.title?.trim() || "입력",
        body: item.body as string,
        sample: item.sample ?? null,
      }),
    );
  if (!inputs.length) {
    return NextResponse.json({ ok: false, message: "지식 입력이 비어 있습니다." }, { status: 400 });
  }

  try {
    const executable = await listExecutableActions();
    const record = await createKnowledgeRecord({
      projectId,
      title: body.title?.trim() || inputs[0].title,
      inputs,
      allowRealRuntimeTest: body.allowRealRuntimeTest === true,
      catalog: executable.map((manifest) => ({
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        tags: manifest.tags,
      })),
    });
    const job = await loadStudioJob(record.id);
    return NextResponse.json({ ok: true, enqueued: true, knowledge: summarizeKnowledge(record, job) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "지식 학습을 enqueue하지 못했습니다.";
    const status = /supabase|service_unavailable|ECONN/i.test(message) ? 503 : 400;
    return NextResponse.json({ ok: false, message }, { status });
  }
}
