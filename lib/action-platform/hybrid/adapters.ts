import type {
  CapabilitySupport,
  RuntimeAdapter,
  RuntimeAdapterInfo,
  RuntimeCapability,
  RimvioEnvironment,
} from "@/lib/action-platform/hybrid/types";

function caps(
  environment: RimvioEnvironment,
  rows: Array<[RuntimeCapability, boolean, Partial<CapabilitySupport>?]>,
): CapabilitySupport[] {
  return rows.map(([capability, available, extra]) => ({
    capability,
    available,
    ...extra,
  }));
}

function makeAdapter(info: RuntimeAdapterInfo): RuntimeAdapter {
  const map = new Map(info.capabilities.map((row) => [row.capability, row]));
  return {
    info,
    can(capability) {
      return map.get(capability)?.available === true;
    },
    describe(capability) {
      return (
        map.get(capability) ?? {
          capability,
          available: false,
          reason: "unknown capability",
        }
      );
    },
    listCapabilities() {
      return info.capabilities;
    },
  };
}

export function createWebRuntimeAdapter(): RuntimeAdapter {
  return makeAdapter({
    id: "web",
    environment: "saas",
    displayName: "Rimvio SaaS (Browser)",
    capabilities: caps("saas", [
      ["cloud_hub", true, { requiresOnline: true }],
      ["local_hub", false, { reason: "Use Rimvio Desktop for Local Hub" }],
      ["account_auth", true, { requiresOnline: true }],
      ["llm_gateway", true, { requiresOnline: true }],
      ["studio_ui", true],
      ["agent_loop", true],
      ["browser_automation", true, { reason: "Server-side Playwright sandbox" }],
      ["project_upload", true],
      ["local_filesystem", false, { reason: "Browser cannot access arbitrary PC files" }],
      ["local_terminal", false, { reason: "Open Rimvio Desktop" }],
      ["local_build_test", false, { reason: "Open Rimvio Desktop" }],
      ["git_diff", false, { reason: "Open Rimvio Desktop" }],
      ["sync_cloud", true, { requiresOnline: true }],
      ["offline_work", false, { reason: "SaaS requires network" }],
      ["desktop_shortcut", false],
      ["auto_update", false],
    ]),
  });
}

export function createDesktopRuntimeAdapter(online: boolean): RuntimeAdapter {
  return makeAdapter({
    id: "desktop",
    environment: online ? "desktop" : "local_first",
    displayName: online ? "Rimvio Desktop" : "Rimvio Local-First",
    capabilities: caps(online ? "desktop" : "local_first", [
      ["cloud_hub", online, { requiresOnline: true, reason: online ? undefined : "Offline — cloud Hub paused" }],
      ["local_hub", true],
      ["account_auth", online, { requiresOnline: true }],
      ["llm_gateway", true, { reason: online ? undefined : "Needs API key; may work offline with keys" }],
      ["studio_ui", true],
      ["agent_loop", true],
      ["browser_automation", true],
      ["project_upload", online, { requiresOnline: true }],
      ["local_filesystem", true, { requiresApproval: true }],
      ["local_terminal", true, { requiresApproval: true }],
      ["local_build_test", true, { requiresApproval: true }],
      ["git_diff", true, { requiresApproval: true }],
      ["sync_cloud", online, { requiresOnline: true }],
      ["offline_work", true],
      ["desktop_shortcut", true],
      ["auto_update", online, { requiresOnline: true }],
    ]),
  });
}

export function createCloudRuntimeAdapter(): RuntimeAdapter {
  return makeAdapter({
    id: "cloud",
    environment: "saas",
    displayName: "Cloud Runtime",
    capabilities: caps("saas", [
      ["cloud_hub", true, { requiresOnline: true }],
      ["local_hub", false],
      ["llm_gateway", true, { requiresOnline: true }],
      ["agent_loop", true],
      ["browser_automation", true],
      ["local_filesystem", false],
      ["local_terminal", false],
      ["studio_ui", true],
      ["account_auth", true],
      ["project_upload", true],
      ["local_build_test", false],
      ["git_diff", false],
      ["sync_cloud", true],
      ["offline_work", false],
      ["desktop_shortcut", false],
      ["auto_update", false],
    ]),
  });
}

export function createLocalRuntimeAdapter(): RuntimeAdapter {
  return createDesktopRuntimeAdapter(false);
}
