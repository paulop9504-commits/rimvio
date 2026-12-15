/**
 * Hub package: sandboxed text file write (file adapter).
 * Install into Registry — Agent discovers via tags, never Core-hardcoded.
 */
import { publishAction } from "@/lib/action-platform/registry";
import { registerActionHandler } from "@/lib/action-platform/runtime-handlers";
import type { ActionManifest } from "@/lib/action-platform/types";
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";

export const FILE_WRITE_ACTION_ID = "utility.write-text-file";

export function buildFileWriteManifest(): ActionManifest {
  return {
    id: FILE_WRITE_ACTION_ID,
    name: "워크스페이스 텍스트 파일 쓰기",
    version: "1.0.0",
    description:
      "ACTION_PLATFORM workspace 샌드박스에 텍스트 파일을 씁니다. 임의 OS 경로는 거부하며 샘플·로컬 파일 I/O입니다.",
    category: "utility",
    intent: "workspace_text_file_write",
    role: "create",
    tags: ["utility", "file", "write", "workspace", "text", "code"],
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        content: { type: "string", description: "파일 본문" },
        fileName: { type: "string", description: "선택적 표시 이름" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "fileName", "relativePath", "bytes"],
      properties: {
        accepted: { type: "boolean" },
        fileName: { type: "string" },
        relativePath: { type: "string" },
        bytes: { type: "number" },
        workspacePath: { type: "string" },
        dataMode: { type: "string" },
      },
    },
    preconditions: ["content 입력"],
    steps: [
      {
        id: "write",
        type: "write_workspace_file",
        relativePath: "notes/hub-write.txt",
        fromInput: "content",
      },
    ],
    effects: ["workspace file", "text artifact"],
    permissions: [{ id: "workspace-write", label: "워크스페이스 쓰기", scope: "file.workspace", risk: "low" }],
    runtimeRequirements: { adapter: "file", network: false },
    verification: { rules: ["file_exists", "output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    executionPolicy: {
      idempotency: "non_idempotent",
      retryPolicy: "user_approval_required",
      sideEffectLevel: "local",
      executionGuarantee: "at_most_once",
    },
    evidence: { required: ["runtime_result", "output_schema", "artifact_sha256"] },
    dependencies: [],
    metadata: {
      creatorId: "hub-package",
      dataMode: "fixture",
      fixtureReason: "sandboxed workspace write — not arbitrary disk",
      testInput: { content: "hello from Hub file adapter" },
      minRows: 0,
      discoverySynonyms: ["파일 쓰기", "텍스트 저장", "workspace file", "write file"],
    },
  };
}

/** Publish Manifest to file Registry (handler optional — step is Runtime-native). */
export async function installFileWriteHubPackage(): Promise<{ actionId: string; issues: string[] }> {
  const manifest = buildFileWriteManifest();
  const parsed = validateActionManifest(manifest);
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  const issues = guidelineIssues(manifest);
  if (issues.length) throw new Error(issues.join("; "));
  await publishAction(manifest);
  // No handler required — write_workspace_file is Runtime-native for file adapter.
  registerActionHandler(FILE_WRITE_ACTION_ID, async ({ input }) => ({
    output: {
      accepted: true,
      note: "native write_workspace_file step preferred",
      contentPreview: String(input.content ?? "").slice(0, 40),
    },
    logs: ["file-write package handler unused when step is write_workspace_file"],
    checks: [],
  }));
  return { actionId: FILE_WRITE_ACTION_ID, issues: [] };
}
