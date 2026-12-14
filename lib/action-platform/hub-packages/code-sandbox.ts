/**
 * Hub package: constrained JS sandbox (code adapter).
 * No free-form shell — vm sandbox with forbid-list.
 */
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import { runCodeSandbox } from "@/lib/action-platform/code-sandbox";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const CODE_SANDBOX_ACTION_ID = "utility.code-sandbox";

export function buildCodeSandboxManifest(): ActionManifest {
  return {
    id: CODE_SANDBOX_ACTION_ID,
    name: "JS 코드 샌드박스",
    version: "1.0.0",
    description:
      "허용된 JS만 vm 샌드박스에서 실행합니다. require/process/fs/shell은 거부하며 Hub code adapter Action입니다.",
    category: "utility",
    intent: "code_sandbox_eval",
    role: "compute",
    tags: ["utility", "code", "sandbox", "compute", "javascript"],
    inputSchema: {
      type: "object",
      required: ["code"],
      properties: {
        code: { type: "string", description: "샌드박스 JS (result 할당)" },
        argJson: { type: "string", description: "선택 args JSON" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "status", "result"],
      properties: {
        accepted: { type: "boolean" },
        status: { type: "string" },
        result: { type: "object" },
        message: { type: "string" },
        logs: { type: "array" },
        dataMode: { type: "string" },
      },
    },
    preconditions: ["code 입력"],
    steps: [{ id: "run", type: "invoke_registered" }],
    effects: ["sandbox result", "compute"],
    permissions: [{ id: "sandbox", label: "코드 샌드박스", scope: "compute.sandbox", risk: "medium" }],
    runtimeRequirements: { adapter: "code", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "vm sandbox — not host shell",
      testInput: { code: "result = { sum: 2 + 2 }" },
      minRows: 0,
      discoverySynonyms: ["코드 실행", "샌드박스", "javascript", "계산해줘", "code sandbox"],
    },
  };
}

export async function installCodeSandboxHubPackage(): Promise<{ actionId: string }> {
  const manifest = buildCodeSandboxManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);
  registerActionHandler(CODE_SANDBOX_ACTION_ID, async ({ input }) => {
    let args: Record<string, unknown> = {};
    if (typeof input.argJson === "string" && input.argJson.trim()) {
      try {
        args = JSON.parse(input.argJson) as Record<string, unknown>;
      } catch {
        return {
          output: {
            accepted: false,
            status: "rejected",
            result: null,
            message: "argJson is not valid JSON",
            logs: [],
            dataMode: "fixture",
          },
          logs: ["argJson parse failed"],
          checks: [{ rule: "runtime_accepted", passed: false, detail: "bad argJson" }],
        };
      }
    }
    const ran = runCodeSandbox(String(input.code ?? ""), { args, timeoutMs: 1000 });
    return {
      output: {
        accepted: ran.accepted,
        status: ran.status,
        result: ran.result && typeof ran.result === "object" ? ran.result : { value: ran.result },
        message: ran.message,
        logs: ran.logs,
        dataMode: "fixture",
      },
      logs: ran.logs,
      checks: [
        {
          rule: "runtime_accepted",
          passed: ran.accepted,
          detail: ran.message,
        },
      ],
    };
  });
  return { actionId: CODE_SANDBOX_ACTION_ID };
}
