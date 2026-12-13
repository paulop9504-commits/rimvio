export type RimvioEnvironment = "saas" | "desktop" | "local_first";

export type RuntimeCapability =
  | "cloud_hub"
  | "local_hub"
  | "account_auth"
  | "llm_gateway"
  | "studio_ui"
  | "agent_loop"
  | "browser_automation"
  | "project_upload"
  | "local_filesystem"
  | "local_terminal"
  | "local_build_test"
  | "git_diff"
  | "sync_cloud"
  | "offline_work"
  | "desktop_shortcut"
  | "auto_update";

export type CapabilitySupport = {
  capability: RuntimeCapability;
  available: boolean;
  requiresOnline?: boolean;
  requiresApproval?: boolean;
  reason?: string;
};

export type RuntimeAdapterInfo = {
  id: string;
  environment: RimvioEnvironment;
  displayName: string;
  capabilities: CapabilitySupport[];
};

export type RuntimeAdapter = {
  info: RuntimeAdapterInfo;
  can(capability: RuntimeCapability): boolean;
  describe(capability: RuntimeCapability): CapabilitySupport;
  listCapabilities(): CapabilitySupport[];
};
