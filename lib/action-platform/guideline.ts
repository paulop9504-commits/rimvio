import type { ActionManifest } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

export function guidelineIssues(manifest: ActionManifest, handlerSource?: string): string[] {
  const parsed = validateActionManifest(manifest);
  const issues = parsed.ok ? [] : [...parsed.errors];

  const isWindowsLocal = manifest.runtimeRequirements.adapter === "windows-local";
  const isMacosLocal = manifest.runtimeRequirements.adapter === "macos-local";
  const isFileAdapter = manifest.runtimeRequirements.adapter === "file";
  const isCodeAdapter = manifest.runtimeRequirements.adapter === "code";
  const isRegisteredOnly =
    manifest.steps.length > 0 && manifest.steps.every((step) => step.type === "invoke_registered");
  const isWorkspaceFileOnly =
    manifest.steps.length > 0 &&
    manifest.steps.every((step) => step.type === "write_workspace_file" || step.type === "invoke_registered");

  if (isWindowsLocal) {
    if (!manifest.verification.rules.includes("runtime_accepted")) {
      issues.push("windows-local actions must verify runtime_accepted");
    }
    if (!manifest.verification.rules.includes("output_schema")) {
      issues.push("windows-local actions must verify output_schema");
    }
    const onlyShutdown = manifest.steps.every((step) => step.type === "windows_shutdown");
    const onlyRegistered = isRegisteredOnly;
    if (!onlyShutdown && !onlyRegistered) {
      issues.push("windows-local MVP actions may only use windows_shutdown or invoke_registered steps");
    }
    if (
      onlyShutdown &&
      !manifest.permissions.some((permission) => permission.destructive && permission.requiresConfirmation)
    ) {
      issues.push("windows-local destructive actions must require confirmation");
    }
    if (
      onlyRegistered &&
      manifest.permissions.some((p) => p.destructive) &&
      !manifest.permissions.some((p) => p.destructive && p.requiresConfirmation)
    ) {
      issues.push("windows-local destructive interact actions must require confirmation");
    }
  } else if (isMacosLocal) {
    if (!manifest.verification.rules.includes("runtime_accepted")) {
      issues.push("macos-local actions must verify runtime_accepted");
    }
    if (!manifest.verification.rules.includes("output_schema")) {
      issues.push("macos-local actions must verify output_schema");
    }
    if (!isRegisteredOnly) {
      issues.push("macos-local MVP actions may only use invoke_registered steps");
    }
    const platforms = manifest.platforms ?? [];
    if (platforms.length > 0 && !platforms.includes("macos") && !platforms.includes("cross-platform")) {
      issues.push("macos-local actions should declare platforms including macos");
    }
  } else if (isFileAdapter) {
    if (!isWorkspaceFileOnly) {
      issues.push("file adapter may only use write_workspace_file or invoke_registered steps");
    }
    if (!manifest.verification.rules.includes("output_schema")) {
      issues.push("file adapter actions must verify output_schema");
    }
    if (!manifest.verification.rules.includes("file_exists") && !manifest.verification.rules.includes("runtime_accepted")) {
      issues.push("file adapter actions must verify file_exists or runtime_accepted");
    }
  } else if (isCodeAdapter) {
    if (!isRegisteredOnly) {
      issues.push("code adapter may only use invoke_registered (no free-form shell)");
    }
    if (!manifest.verification.rules.includes("output_schema")) {
      issues.push("code adapter actions must verify output_schema");
    }
    if (!manifest.verification.rules.includes("runtime_accepted")) {
      issues.push("code adapter actions must verify runtime_accepted");
    }
  } else if (isRegisteredOnly) {
    if (!manifest.verification.rules.includes("output_schema")) {
      issues.push("invoke_registered actions must verify output_schema");
    }
    if (!manifest.verification.rules.includes("runtime_accepted")) {
      issues.push("invoke_registered actions must verify runtime_accepted");
    }
  } else if (
    !manifest.verification.rules.includes("file_exists") ||
    !manifest.verification.rules.includes("output_schema")
  ) {
    issues.push("verification must include file_exists and output_schema");
  }

  if (!Array.isArray(manifest.tags) || manifest.tags.length === 0) {
    issues.push("tags required for Hub Discovery");
  }
  if (manifest.metadata.dataMode === "fixture" && !manifest.metadata.fixtureReason && !manifest.description.includes("샘플")) {
    issues.push("fixture actions must say they use sample data");
  }
  if (manifest.metadata.dataMode === "live" && manifest.runtimeRequirements.adapter === "fixture") {
    issues.push("live dataMode cannot use the fixture adapter");
  }
  if (manifest.runtimeRequirements.network && manifest.runtimeRequirements.adapter === "fixture") {
    issues.push("fixture adapter cannot require network");
  }
  if (handlerSource && !handlerSource.includes(manifest.id)) {
    issues.push("handler.ts does not mention the action id");
  }
  if (manifest.runtimeRequirements.adapter === "api" && manifest.steps.some((step) => step.type === "stock_brief")) {
    if (!manifest.verification.rules.includes("live_quotes")) {
      issues.push("stock_brief actions must verify live_quotes");
    }
  }
  return issues;
}
