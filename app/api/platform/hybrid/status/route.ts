import { NextResponse } from "next/server";
import { listAllAdapters, listLocalHubActions, resolveRuntimeAdapter } from "@/lib/action-platform/hybrid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const envParam = url.searchParams.get("env");
  const online = url.searchParams.get("online") !== "0";
  const environment =
    envParam === "desktop" || envParam === "local_first" || envParam === "saas" ? envParam : undefined;
  const adapter = resolveRuntimeAdapter({ environment, online });
  const local = await listLocalHubActions();
  return NextResponse.json({
    ok: true,
    environment: adapter.info.environment,
    adapter: adapter.info,
    capabilities: adapter.listCapabilities(),
    localHubCount: local.length,
    localHubWithHandlers: local.filter((row) => row.runtimeHandlerInstalled).length,
    localHubIncludedInDiscovery: adapter.can("local_hub"),
    adapters: listAllAdapters(online).map((item) => item.info),
    phase: {
      1: "electron+studio+adapters",
      "1b": "local hub invoke_registered release package",
      2: "local fs/terminal ipc — next",
      3: "hub sync — next",
      4: "desktop coding loop parity — llm/browser shared",
      5: "installer hardening — nsis+updater exist",
    },
  });
}
