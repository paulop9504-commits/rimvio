import { NextResponse } from "next/server";
import { resolveNetworkActor } from "@/lib/action-platform/action-network/actor";
import { handleNetworkRequest } from "@/lib/action-platform/action-network/api";
import { isNetworkError } from "@/lib/action-platform/action-network/errors";
import { networkStore } from "@/lib/action-platform/action-network/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Params = { params: Promise<{ path: string[] }> };

async function dispatch(request: Request, { params }: Params) {
  const { path } = await params;
  let actor;
  try {
    actor = await resolveNetworkActor(request);
  } catch (error) {
    if (isNetworkError(error)) {
      return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, code: "unauthenticated", message: "sign in required" }, { status: 401 });
  }
  let body: Record<string, unknown> = {};
  if (request.method !== "GET" && request.method !== "HEAD") {
    const text = await request.text();
    if (text.length > 200_000) return NextResponse.json({ ok: false, code: "bad_request", message: "body too large" }, { status: 413 });
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
        body = parsed as Record<string, unknown>;
      } catch {
        return NextResponse.json({ ok: false, code: "bad_request", message: "JSON object body required" }, { status: 400 });
      }
    }
  }
  const result = await handleNetworkRequest({
    method: request.method,
    path,
    query: new URL(request.url).searchParams,
    body,
    actor,
    store: networkStore(),
  });
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = dispatch;
export const POST = dispatch;
export const PATCH = dispatch;
