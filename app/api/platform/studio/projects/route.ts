import { NextResponse } from "next/server";
import { createProject, listProjects } from "@/lib/action-platform/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ ok: true, projects: await listProjects() });
}

export async function POST(request: Request) {
  let body: { name?: string } = {};
  try {
    body = (await request.json()) as { name?: string };
  } catch {
    body = {};
  }
  const project = await createProject(body.name ?? "새 Action");
  return NextResponse.json({ ok: true, project });
}
