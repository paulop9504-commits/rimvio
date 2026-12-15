/**
 * Draft Action scaffolds — reuses Action Standard / Studio guide patterns.
 * Agent Core does not execute arbitrary generated code.
 */
import type { ActionManifest } from "@/lib/action-platform/types";

export function draftPdfMergeManifest(projectKey: string): ActionManifest {
  const id = `generated.pdf-merge.${projectKey}`.slice(0, 80);
  return {
    id,
    name: "PDF 병합 (생성됨)",
    version: "0.1.0",
    description:
      "허용 폴더의 PDF 파일들을 순서대로 이어 붙여 하나의 PDF로 저장합니다. 복잡한 PDF 구조는 깨질 수 있으며, 검증된 Trusted Action이 되기 전엔 Sandbox/승인 실행만 허용됩니다. 샘플·로컬 파일 I/O입니다.",
    category: "data",
    intent: "pdf_merge",
    role: "create",
    tags: ["pdf", "merge", "document", "file", "generated", "office"],
    inputSchema: {
      type: "object",
      required: [],
      properties: {
        sourceDir: { type: "string", description: "PDF가 있는 allowlisted 폴더" },
        outputPath: { type: "string" },
        confirmOverwrite: { type: "boolean" },
        fixture: { type: "boolean" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["accepted", "dryRun", "dataMode"],
      properties: {
        accepted: { type: "boolean" },
        dryRun: { type: "boolean" },
        dataMode: { type: "string" },
        message: { type: "string" },
        inputFiles: { type: "array" },
        outputPath: { type: "string" },
        outputBytes: { type: "number" },
        verified: { type: "boolean" },
      },
    },
    preconditions: ["allowlisted sourceDir or fixture"],
    steps: [{ id: "merge", type: "invoke_registered" }],
    effects: ["pdf merge artifact"],
    permissions: [
      { id: "file-pdf-merge", label: "PDF 병합", scope: "file.allowlisted", risk: "medium" },
    ],
    platforms: ["windows", "cross-platform"],
    runtimeRequirements: { adapter: "windows-local", network: false },
    verification: { rules: ["output_schema", "runtime_accepted"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["runtime_result", "output_schema"] },
    dependencies: [],
    metadata: {
      creatorId: "capability-acquisition",
      dataMode: "fixture",
      fixtureReason: "generated Action — not auto-trusted; sample/allowlisted only",
      testInput: { fixture: true },
      minRows: 0,
      discoverySynonyms: ["pdf 합치", "pdf 병합", "pdf merge", "피디에프 합쳐"],
    },
  };
}

export function draftActionForCategory(
  category: string | null,
  projectKey: string,
): ActionManifest | null {
  if (category === "pdf_merge") return draftPdfMergeManifest(projectKey);
  return null;
}
