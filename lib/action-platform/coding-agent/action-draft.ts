/**
 * Turn a passed Studio run into an action.json draft.
 * Hub executes that manifest only. Publishing stays behind approval.
 */
import path from "node:path";
import { listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import { platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { ActionManifest, TableData } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

type FoundationRecord = {
  purpose?: string;
  changedFiles?: string[];
  commands?: Array<string | null>;
  tools?: Array<{ name?: string; ok?: boolean }>;
  terminalLog?: string | null;
};

function resultCell(line: string): string | number {
  const trimmed = line.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed.slice(0, 200);
}

function lastOutput(log: string): string {
  const lines = log.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.at(-1) ?? "";
}

function passedCommand(record: FoundationRecord): { command: string; output: string } | null {
  const commands = record.commands ?? [];
  let seen = -1;
  let command = "";
  for (const tool of record.tools ?? []) {
    if (tool.name !== "terminal.run") continue;
    seen += 1;
    if (tool.ok) command = String(commands[seen] ?? "").trim();
  }
  const output = lastOutput(record.terminalLog ?? "");
  if (!command || !output) return null;
  return { command, output };
}

export function actionIdForProject(projectId: string): string {
  return `studio.${safeSegment(projectId).toLowerCase()}`;
}

export function fixtureIdForProject(projectId: string): string {
  return `studio-result-${safeSegment(projectId).toLowerCase()}`;
}

export function manifestFromFoundation(projectId: string, record: FoundationRecord): ActionManifest | null {
  const passed = passedCommand(record);
  if (!passed) return null;
  const { command } = passed;
  const purpose = (record.purpose ?? "Studio 결과").trim().slice(0, 120) || "Studio 결과";
  const files = (record.changedFiles ?? []).filter((file) => file && file !== "action.json" && file !== "handler.ts");
  const id = actionIdForProject(projectId);
  const fixtureId = fixtureIdForProject(projectId);
  return {
    id,
    name: purpose.slice(0, 40),
    version: "0.1.0",
    description: `${purpose}. Studio에서 확인한 결과를 샘플 표로 옮겼습니다. Hub는 action.json만 실행합니다.`,
    category: "studio",
    intent: "studio_result_xlsx",
    role: "create",
    tags: ["studio", "fixture", "xlsx"],
    inputSchema: { type: "object", properties: { note: { type: "string", description: "메모" } }, required: [] },
    outputSchema: {
      type: "object",
      properties: {
        fileName: { type: "string" },
        rowCount: { type: "number" },
        dataMode: { type: "string" },
      },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["Studio 실행이 통과한 기록이 있다"],
    steps: [
      { id: "table", type: "emit_table", fixtureId, title: "Studio 결과" },
      { id: "file", type: "write_xlsx", from: "table", filename: "studio-result.xlsx" },
    ],
    effects: ["기록된 Studio 결과를 xlsx로 저장"],
    permissions: [{ id: "local-file", label: "결과 파일 생성", scope: "workspace-artifact", risk: "low" }],
    runtimeRequirements: { adapter: "fixture", network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] },
    dependencies: [],
    metadata: {
      creatorId: "studio",
      dataMode: "fixture",
      fixtureReason: `Hub는 기록된 명령 결과를 샘플로 실행합니다. 명령: ${command}. 파일을 다시 실행하지 않습니다.`,
      testInput: {},
      minRows: 1,
      discoverySynonyms: files.slice(0, 8),
    },
  };
}

export function tableFromFoundation(record: FoundationRecord): TableData | null {
  const passed = passedCommand(record);
  if (!passed) return null;
  const { command, output } = passed;
  const files = (record.changedFiles ?? []).filter(Boolean).join(", ").slice(0, 200);
  return {
    title: "Studio 결과",
    columns: ["항목", "값"],
    rows: [
      ["명령", command],
      ["결과", resultCell(output)],
      ["파일", files || "(없음)"],
    ],
  };
}

export async function draftActionFromFoundation(projectId: string): Promise<{ ok: boolean; message: string }> {
  const files = await listProjectFiles(projectId);
  if (files.some((file) => file.path === "action.json")) {
    return { ok: false, message: "action.json이 이미 있어 덮어쓰지 않았습니다." };
  }
  const record = await readJson<FoundationRecord>(
    path.join(platformRoot(), "projects", safeSegment(projectId), "foundation.json"),
  );
  if (!record) return { ok: false, message: "통과한 실행 기록이 없습니다." };
  const manifest = manifestFromFoundation(projectId, record);
  const table = tableFromFoundation(record);
  if (!manifest || !table) return { ok: false, message: "통과한 실행 기록이 없습니다." };
  const validated = validateActionManifest(manifest);
  if (!validated.ok) return { ok: false, message: validated.errors.join("; ") };
  await writeJson(path.join(platformRoot(), "fixtures", `${fixtureIdForProject(projectId)}.json`), table);
  await writeProjectFile(projectId, "action.json", `${JSON.stringify(validated.manifest, null, 2)}\n`);
  if (!files.some((file) => file.path === "handler.ts")) {
    await writeProjectFile(
      projectId,
      "handler.ts",
      `/** Runtime executes action.json. This file is editor-only. */\nexport const actionId = ${JSON.stringify(validated.manifest.id)};\n`,
    );
  }
  return { ok: true, message: "action.json 초안을 만들었습니다. Hub 배포는 승인이 필요합니다." };
}
