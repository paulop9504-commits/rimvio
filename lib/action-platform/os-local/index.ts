export type {
  ActionPlatformTag,
  HostOsPlatform,
  OsLocalAdapter,
  OsLocalOp,
  OsLocalResult,
} from "@/lib/action-platform/os-local/types";
export { resolveHostPlatform, hostPlatformLabel } from "@/lib/action-platform/os-local/host-platform";
export {
  isActionPlatformTag,
  defaultPlatformsForAdapter,
  resolveActionPlatforms,
  actionSupportsHostPlatform,
  assertActionPlatformCompatible,
} from "@/lib/action-platform/os-local/platforms";
export {
  defaultAllowlistedRoots,
  resolveSafePath,
  resolveMacosApp,
  MACOS_APP_ALLOWLIST,
} from "@/lib/action-platform/os-local/sandbox-paths";
export {
  createMacosLocalAdapter,
  getMacosLocalAdapter,
  resetMacosLocalAdapterForTests,
} from "@/lib/action-platform/os-local/macos-local";
