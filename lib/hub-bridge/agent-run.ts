import type { AgentRunRequest, AgentRunResult } from "@/lib/hub-bridge/contracts/agent-run";
import { isHubBridgeOk } from "@/lib/hub-bridge/contracts/api-body";
import { fetchHubApiDirect, fetchHubBridge } from "@/lib/hub-bridge/hub-http";

export type HubAgentRunOutcome = {
  readonly ok: boolean;
  readonly result: AgentRunResult | null;
  readonly errorKo: string | null;
  readonly httpStatus: number;
};

async function parseAgentRunResponse(
  res: Awaited<ReturnType<typeof fetchHubApiDirect<AgentRunResult>>>,
): Promise<HubAgentRunOutcome> {
  if (!res.ok) {
    return {
      ok: false,
      result: null,
      errorKo: res.message,
      httpStatus: res.status,
    };
  }
  if (!isHubBridgeOk(res.body)) {
    return {
      ok: false,
      result: null,
      errorKo: res.body.message ?? "Hub Agent 실행 실패",
      httpStatus: res.status,
    };
  }
  return { ok: true, result: res.body.data, errorKo: null, httpStatus: res.status };
}

export async function runHubAgentServer(input: AgentRunRequest): Promise<HubAgentRunOutcome> {
  const res = await fetchHubApiDirect<AgentRunResult>("/api/agent/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseAgentRunResponse(res);
}

export async function runHubAgentClient(input: AgentRunRequest): Promise<HubAgentRunOutcome> {
  const res = await fetchHubBridge<AgentRunResult>("/api/hub-bridge/agent/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseAgentRunResponse(res);
}

export async function runHubAgent(input: AgentRunRequest): Promise<HubAgentRunOutcome> {
  if (typeof window === "undefined") {
    return runHubAgentServer(input);
  }
  return runHubAgentClient(input);
}
