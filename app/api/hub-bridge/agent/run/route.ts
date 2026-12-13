import { NextResponse } from "next/server";
import type { AgentRunRequest, AgentRunResult } from "@/lib/hub-bridge/contracts/agent-run";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { fetchHubApiDirect } from "@/lib/hub-bridge/hub-http";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  let body: AgentRunRequest;
  try {
    body = (await request.json()) as AgentRunRequest;
  } catch {
    return NextResponse.json(
      { ok: false, code: "validation_error", message: "Invalid JSON body" },
      { status: 400 },
    );
  }

  if (!body.utterance?.trim()) {
    return NextResponse.json(
      { ok: false, code: "validation_error", message: "utterance is required" },
      { status: 400 },
    );
  }

  const res = await fetchHubApiDirect<AgentRunResult>("/api/agent/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    return NextResponse.json(
      { ok: false, code: "hub_unreachable", message: res.message },
      { status: res.status >= 400 ? res.status : 502 },
    );
  }

  if (!isHubBridgeOk(res.body)) {
    return NextResponse.json(res.body, { status: res.status });
  }

  return NextResponse.json(res.body, { status: res.status });
}
