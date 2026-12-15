/**
 * Hub package: macos-local probe (status / allowlisted FS / app open).
 * Discovery binds via tags — Core must not hardcode this id.
 */
import { getMacosLocalAdapter } from "@/lib/action-platform/os-local";
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";
import { getCurrentExecuteOptions } from "@/lib/action-platform/runtime";

export const MACOS_LOCAL_PROBE_ACTION_ID = "desktop.macos-local-probe";

export function buildMacosLocalProbeManifest(): ActionManifest {
  return {
    id: MACOS_LOCAL_PROBE_ACTION_ID,
    name: "macOS Local Runtime 프로브",
    version: "1.0.0",
    description:
      "macOS Local Runtime(allowlisted FS·앱 open) 상태/목록/읽기/쓰기/실행. Accessibility UI Automation은 포함하지 않습니다. Windows에서는 실행되지 않습니다.",
    category: "desktop",
    intent: "macos_local_runtime_probe",
    role: "interact",
    tags: ["desktop", "macos", "local", "file", "probe", "runtime"],
    platforms: ["macos"],
    inputSchema: {
      type: "object",
      required: ["op"],
      properties: {
        op: {
          type: "string",
          description: "status | list_dir | read_file | write_file | launch_app",
        },
        path: { type: "string", description: "allowlisted absolute/relative path" },
        content: { type: "string", description: "write_file body" },
        appId: { type: "string", description: "textedit|preview|finder|calculator" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "status", "message", "dryRun", "adapter"],
      properties: {
        accepted: { type: "boolean" },
        status: { type: "string" },
        message: { type: "string" },
        dryRun: { type: "boolean" },
        adapter: { type: "string" },
        platform: { type: "string" },
        data: { type: "object" },
        dataMode: { type: "string" },
      },
    },
    preconditions: ["macOS host or dry-run status"],
    steps: [{ id: "probe", type: "invoke_registered" }],
    effects: ["macos-local probe"],
    permissions: [
      {
        id: "macos-local",
        label: "macOS Local Runtime",
        scope: "os.macos.local",
        risk: "medium",
      },
    ],
    runtimeRequirements: { adapter: "macos-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "live",
      fixtureReason: "macos-local allowlisted ops; Accessibility not claimed",
      testInput: { op: "status" },
      minRows: 0,
      discoverySynonyms: ["macos local", "mac 파일", "텍스트편집기", "macos runtime"],
    },
  };
}

export async function installMacosLocalProbeHubPackage(): Promise<{ actionId: string; issues: string[] }> {
  const manifest = buildMacosLocalProbeManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);

  registerActionHandler(MACOS_LOCAL_PROBE_ACTION_ID, async ({ input }) => {
    const opts = getCurrentExecuteOptions();
    const dryRun = opts.dryRun === true;
    const opRaw = String(input.op ?? "status").trim();
    const adapter = getMacosLocalAdapter();
    let result;
    if (opRaw === "list_dir") {
      result = await adapter.run({ op: "list_dir", path: String(input.path ?? "") }, { dryRun });
    } else if (opRaw === "read_file") {
      result = await adapter.run({ op: "read_file", path: String(input.path ?? "") }, { dryRun });
    } else if (opRaw === "write_file") {
      result = await adapter.run(
        { op: "write_file", path: String(input.path ?? ""), content: String(input.content ?? "") },
        { dryRun },
      );
    } else if (opRaw === "launch_app") {
      result = await adapter.run({ op: "launch_app", appId: String(input.appId ?? "") }, { dryRun });
    } else {
      result = await adapter.run({ op: "status" }, { dryRun });
    }
    return {
      output: {
        ...result,
        dataMode: result.dryRun ? "fixture" : "live",
      },
      logs: [`macos-local ${result.status}`],
      checks: [],
    };
  });

  return { actionId: MACOS_LOCAL_PROBE_ACTION_ID, issues: [] };
}
