import {
  createCloudRuntimeAdapter,
  createDesktopRuntimeAdapter,
  createLocalRuntimeAdapter,
  createWebRuntimeAdapter,
} from "@/lib/action-platform/hybrid/adapters";
import type { RuntimeAdapter, RuntimeCapability, RimvioEnvironment } from "@/lib/action-platform/hybrid/types";

export type DesktopBridge = {
  environment: RimvioEnvironment;
  online: boolean;
  version?: string;
  mode?: "studio" | "companion";
};

declare global {
  interface Window {
    rimvioDesktop?: DesktopBridge & {
      getEnvironment?: () => Promise<DesktopBridge>;
      getCapabilities?: () => Promise<ReturnType<RuntimeAdapter["listCapabilities"]>>;
      openStudio?: () => Promise<boolean>;
      openPath?: (target: string) => Promise<{ ok: boolean; message?: string }>;
      pickFolder?: () => Promise<{ ok: boolean; path?: string; message?: string }>;
      createDesktopShortcut?: () => Promise<{ ok: boolean; message?: string }>;
    };
    rimvioPc?: unknown;
  }
}

export function detectEnvironment(): RimvioEnvironment {
  if (typeof window !== "undefined" && window.rimvioDesktop) {
    return window.rimvioDesktop.online === false ? "local_first" : "desktop";
  }
  if (typeof process !== "undefined" && process.env.RIMVIO_RUNTIME === "desktop") {
    return "desktop";
  }
  if (typeof process !== "undefined" && process.env.RIMVIO_RUNTIME === "local_first") {
    return "local_first";
  }
  return "saas";
}

export function resolveRuntimeAdapter(options?: {
  environment?: RimvioEnvironment;
  online?: boolean;
}): RuntimeAdapter {
  const environment = options?.environment ?? detectEnvironment();
  const online = options?.online ?? true;
  if (environment === "saas") return createWebRuntimeAdapter();
  if (environment === "local_first") return createLocalRuntimeAdapter();
  return createDesktopRuntimeAdapter(online);
}

export function resolveCapabilityOrExplain(
  capability: RuntimeCapability,
  options?: { environment?: RimvioEnvironment; online?: boolean },
): { ok: true; adapter: RuntimeAdapter } | { ok: false; message: string; adapter: RuntimeAdapter } {
  const adapter = resolveRuntimeAdapter(options);
  if (adapter.can(capability)) return { ok: true, adapter };
  const detail = adapter.describe(capability);
  return {
    ok: false,
    adapter,
    message: detail.reason ?? `${capability} unavailable in ${adapter.info.displayName}`,
  };
}

export function listAllAdapters(online = true): RuntimeAdapter[] {
  return [createWebRuntimeAdapter(), createDesktopRuntimeAdapter(online), createCloudRuntimeAdapter(), createLocalRuntimeAdapter()];
}
