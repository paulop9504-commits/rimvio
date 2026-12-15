/**
 * Shared OS-local Action Runtime surface (ADR-045 Executor capability — not a new Agent Runtime).
 * Windows and macOS implement the same ops; Core never imports Win32/Accessibility APIs here.
 */

export type HostOsPlatform = "windows" | "macos" | "linux" | "unknown";

/** Manifest `platforms` values — omit = inferred from adapter (backward compatible). */
export type ActionPlatformTag = "windows" | "macos" | "cross-platform";

export type OsLocalOp =
  | { op: "status" }
  | { op: "list_dir"; path: string }
  | { op: "read_file"; path: string }
  | { op: "write_file"; path: string; content: string }
  | { op: "launch_app"; appId: string };

export type OsLocalResult = {
  accepted: boolean;
  status: string;
  message: string;
  dryRun: boolean;
  platform: HostOsPlatform;
  adapter: "windows-local" | "macos-local";
  data?: Record<string, unknown>;
};

export type OsLocalAdapter = {
  readonly id: "windows-local" | "macos-local";
  readonly platform: HostOsPlatform;
  /** True when this process can run real ops for this adapter. */
  isHostCompatible(): boolean;
  status(): OsLocalResult;
  run(op: OsLocalOp, options?: { dryRun?: boolean }): Promise<OsLocalResult>;
};
