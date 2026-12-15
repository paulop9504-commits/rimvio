import type { HostOsPlatform } from "@/lib/action-platform/os-local/types";

/**
 * Resolve host OS for Discovery / Runtime gates.
 * Override: RIMVIO_OS_PLATFORM=windows|macos|linux (tests only).
 */
export function resolveHostPlatform(
  nodePlatform: NodeJS.Platform = process.platform,
): HostOsPlatform {
  const override = (process.env.RIMVIO_OS_PLATFORM ?? "").trim().toLowerCase();
  if (override === "windows" || override === "macos" || override === "linux") {
    return override;
  }
  if (nodePlatform === "win32") return "windows";
  if (nodePlatform === "darwin") return "macos";
  if (nodePlatform === "linux") return "linux";
  return "unknown";
}

export function hostPlatformLabel(platform: HostOsPlatform = resolveHostPlatform()): string {
  if (platform === "windows") return "Windows";
  if (platform === "macos") return "macOS";
  if (platform === "linux") return "Linux";
  return "unknown OS";
}
