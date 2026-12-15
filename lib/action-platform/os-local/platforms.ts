import { resolveHostPlatform, hostPlatformLabel } from "@/lib/action-platform/os-local/host-platform";
import type { ActionPlatformTag, HostOsPlatform } from "@/lib/action-platform/os-local/types";
import type { ActionManifest, RuntimeAdapterKind } from "@/lib/action-platform/types";

const TAGS: ActionPlatformTag[] = ["windows", "macos", "cross-platform"];

export function isActionPlatformTag(value: unknown): value is ActionPlatformTag {
  return typeof value === "string" && TAGS.includes(value as ActionPlatformTag);
}

/** Infer platforms when Manifest omits `platforms` (backward compatible). */
export function defaultPlatformsForAdapter(adapter: RuntimeAdapterKind): ActionPlatformTag[] {
  if (adapter === "windows-local") return ["windows"];
  if (adapter === "macos-local") return ["macos"];
  return ["cross-platform"];
}

export function resolveActionPlatforms(manifest: Pick<ActionManifest, "platforms" | "runtimeRequirements">): ActionPlatformTag[] {
  if (Array.isArray(manifest.platforms) && manifest.platforms.length > 0) {
    return [...new Set(manifest.platforms.filter(isActionPlatformTag))];
  }
  return defaultPlatformsForAdapter(manifest.runtimeRequirements.adapter);
}

export function actionSupportsHostPlatform(
  manifest: Pick<ActionManifest, "platforms" | "runtimeRequirements">,
  host: HostOsPlatform = resolveHostPlatform(),
): boolean {
  const platforms = resolveActionPlatforms(manifest);
  if (platforms.includes("cross-platform")) return true;
  if (host === "windows") return platforms.includes("windows");
  if (host === "macos") return platforms.includes("macos");
  return false;
}

export function assertActionPlatformCompatible(
  manifest: Pick<ActionManifest, "id" | "name" | "platforms" | "runtimeRequirements">,
  host: HostOsPlatform = resolveHostPlatform(),
): { ok: true } | { ok: false; reason: string } {
  if (actionSupportsHostPlatform(manifest, host)) return { ok: true };
  const platforms = resolveActionPlatforms(manifest).join(", ");
  return {
    ok: false,
    reason: `Action 「${manifest.name}」(${manifest.id})는 platforms=[${platforms}] 전용입니다. 현재 호스트는 ${hostPlatformLabel(host)} — Runtime을 호출하지 않았습니다.`,
  };
}
