import type { ConnectedHub, RemoteInvokeResult } from "@/lib/hub/federation/types";
import {
  listHubReleasePackagesClient,
  listHubReleasePackagesServer,
} from "@/lib/hub-bridge/release-packages";
import { resolveReleasePackageIdForCapability } from "@/lib/hub-bridge/map-release-federation";
import { runHubAgent } from "@/lib/hub-bridge/agent-run";

export async function invokeHubCertifiedCapability(input: {
  readonly hub: ConnectedHub;
  readonly capabilityId: string;
  readonly platformId?: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}): Promise<RemoteInvokeResult> {
  const started = Date.now();
  const utterance = String(input.payload.utterance ?? input.payload.query ?? "").trim();
  if (!utterance) {
    return {
      ok: false,
      hubId: input.hub.hubId,
      capabilityId: input.capabilityId,
      errorKo: "utterance가 필요합니다",
      durationMs: Date.now() - started,
      routedVia: "primary",
      attemptedHubIds: [input.hub.hubId],
    };
  }

  let releasePackageId = String(input.payload.releasePackageId ?? "").trim();
  if (!releasePackageId) {
    const packages =
      typeof window === "undefined"
        ? await listHubReleasePackagesServer()
        : await listHubReleasePackagesClient();
    releasePackageId =
      resolveReleasePackageIdForCapability({
        capabilityId: input.capabilityId,
        platformId: input.platformId,
        packages,
      }) ?? "";
  }

  if (!releasePackageId) {
    return {
      ok: false,
      hubId: input.hub.hubId,
      capabilityId: input.capabilityId,
      errorKo: "게시된 릴리즈가 없습니다 · Hub에서 Test Lab 후 Publish하세요",
      durationMs: Date.now() - started,
      routedVia: "primary",
      attemptedHubIds: [input.hub.hubId],
    };
  }

  const run = await runHubAgent({
    utterance,
    releasePackageId,
    domainId: input.platformId?.trim() || undefined,
  });

  if (!run.ok || !run.result) {
    return {
      ok: false,
      hubId: input.hub.hubId,
      capabilityId: input.capabilityId,
      errorKo: run.errorKo ?? "Hub Agent 실행 실패",
      durationMs: Date.now() - started,
      routedVia: "primary",
      attemptedHubIds: [input.hub.hubId],
    };
  }

  return {
    ok: true,
    hubId: input.hub.hubId,
    capabilityId: input.capabilityId,
    output: {
      ...run.result,
      releasePackageId,
      compareRows: run.result.compareRows,
    },
    durationMs: Date.now() - started,
    routedVia: "primary",
    attemptedHubIds: [input.hub.hubId],
  };
}
