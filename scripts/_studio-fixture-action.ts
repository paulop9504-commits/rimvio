/** Shared by Studio tests: publishes a fixture-backed Action into the registry under ACTION_PLATFORM_ROOT. */
import assert from "node:assert/strict";
import path from "node:path";
import { publishAction } from "../lib/action-platform/registry";
import { ensureDir, platformRoot, writeJson } from "../lib/action-platform/store";
import { validateActionManifest } from "../lib/action-platform/validate";
import type { ActionManifest } from "../lib/action-platform/types";

export async function makeAction(input: {
  id: string;
  name: string;
  tags: string[];
  required?: string[];
  confirm?: boolean;
}): Promise<ActionManifest> {
  const fixtureId = `studio-result-${input.id.replace(/\./g, "-")}`;
  await ensureDir(path.join(platformRoot(), "fixtures"));
  await writeJson(path.join(platformRoot(), "fixtures", `${fixtureId}.json`), {
    title: input.name,
    columns: ["항목", "값"],
    rows: [["a", "1"], ["b", "2"]],
  });
  const raw = {
    id: input.id,
    name: input.name,
    version: "1.0.0",
    description: `${input.name} (fixture)`,
    category: "composition",
    intent: "composition_demo",
    role: "create" as const,
    tags: input.tags,
    inputSchema: {
      type: "object" as const,
      properties: {
        note: { type: "string" as const },
        subject: { type: "string" as const },
        confirmation: { type: "boolean" as const },
      },
      required: input.required ?? [],
    },
    outputSchema: {
      type: "object" as const,
      properties: {
        fileName: { type: "string" as const },
        rowCount: { type: "number" as const },
        dataMode: { type: "string" as const },
      },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["fixture available"],
    steps: [
      { id: "table", type: "emit_table" as const, fixtureId, title: input.name },
      { id: "file", type: "write_xlsx" as const, from: "table", filename: `${input.id}.xlsx` },
    ],
    effects: ["write fixture"],
    permissions: [
      {
        id: "local-file",
        label: "result file",
        scope: "workspace-artifact",
        risk: input.confirm ? ("medium" as const) : ("low" as const),
        requiresConfirmation: input.confirm ?? false,
      },
    ],
    runtimeRequirements: { adapter: "fixture" as const, network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] as const },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] as const },
    dependencies: [],
    metadata: { creatorId: "comp-test", dataMode: "fixture" as const, fixtureReason: "test", testInput: {}, minRows: 1 },
  };
  const parsed = validateActionManifest(raw);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  if (!parsed.ok) throw new Error("manifest invalid");
  await publishAction(parsed.manifest);
  return parsed.manifest;
}
