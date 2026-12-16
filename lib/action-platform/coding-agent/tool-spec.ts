/**
 * Phase 9 — Tool Calling specs for the existing Studio coding agent.
 * Unregistered tools never run. Args are schema-validated before execute.
 */
import type { AgentToolName } from "@/lib/action-platform/coding-agent/types";

export type ToolPermission =
  | "project.read"
  | "project.write"
  | "project.delete"
  | "terminal.run"
  | "browser.control"
  | "git.read"
  | "git.write"
  | "action.verify"
  | "release.prepare"
  | "sandbox.control"
  | "task.control"
  | "user.approval";

export type ToolExecutionTarget = "studio_workspace" | "local_process" | "browser" | "sandbox" | "hub_action" | "task_state";

export type JsonSchemaLite = {
  type?: "object" | "string" | "number" | "boolean" | "array";
  properties?: Record<string, JsonSchemaLite & { description?: string }>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchemaLite;
  enum?: Array<string | number | boolean>;
};

export type ToolCallingSpec = {
  toolId: AgentToolName;
  name: string;
  description: string;
  inputSchema: JsonSchemaLite;
  requiredPermissions: ToolPermission[];
  executionTarget: ToolExecutionTarget;
  harnessReference: "studio_agent_harness";
  runtimeRequirements: string[];
  outputSchema: JsonSchemaLite;
  verificationReference: string | null;
  shipped: boolean;
};

const OBJECT: JsonSchemaLite = { type: "object", additionalProperties: true };
const STRING_PATH: JsonSchemaLite = {
  type: "object",
  properties: { path: { type: "string", description: "Project-relative path" } },
  required: ["path"],
  additionalProperties: false,
};

const SPECS: Partial<Record<AgentToolName, Omit<ToolCallingSpec, "toolId" | "name" | "description" | "shipped">>> = {
  "project.inspect": {
    inputSchema: OBJECT,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.search": {
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.search_code": {
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.list_files": {
    inputSchema: OBJECT,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.get_file_tree": {
    inputSchema: OBJECT,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.get_project_info": {
    inputSchema: OBJECT,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.read_file": {
    inputSchema: STRING_PATH,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.read_context": {
    inputSchema: OBJECT,
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.write_file": {
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, contents: { type: "string" } },
      required: ["path", "contents"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.write"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.create_file": {
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, contents: { type: "string" } },
      required: ["path", "contents"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.write"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "project.apply_patch": {
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, find: { type: "string" }, replace: { type: "string" } },
      required: ["path", "find", "replace"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.write"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "file.create": {
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, contents: { type: "string" } },
      required: ["path", "contents"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.write"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "file.patch": {
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, find: { type: "string" }, replace: { type: "string" } },
      required: ["path", "find", "replace"],
      additionalProperties: false,
    },
    requiredPermissions: ["project.write"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "code.plan_multi_file": {
    inputSchema: {
      type: "object",
      properties: { request: { type: "string", description: "Change request. Defaults to the task request." } },
      additionalProperties: false,
    },
    requiredPermissions: ["project.read"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "file.delete": {
    inputSchema: STRING_PATH,
    requiredPermissions: ["project.delete", "user.approval"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["project_files", "user_approval"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "terminal.run": {
    inputSchema: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
      additionalProperties: false,
    },
    requiredPermissions: ["terminal.run"],
    executionTarget: "local_process",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["local_process", "command_allowlist"],
    outputSchema: OBJECT,
    verificationReference: "exit_code_not_sufficient",
  },
  "build.run": {
    inputSchema: OBJECT,
    requiredPermissions: ["terminal.run"],
    executionTarget: "local_process",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["local_process"],
    outputSchema: OBJECT,
    verificationReference: "exit_code_not_sufficient",
  },
  "test.run": {
    inputSchema: OBJECT,
    requiredPermissions: ["terminal.run"],
    executionTarget: "local_process",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["local_process"],
    outputSchema: OBJECT,
    verificationReference: "test_results",
  },
  "typecheck.run": {
    inputSchema: OBJECT,
    requiredPermissions: ["terminal.run"],
    executionTarget: "local_process",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["local_process"],
    outputSchema: OBJECT,
    verificationReference: "exit_code_not_sufficient",
  },
  "lint.run": {
    inputSchema: OBJECT,
    requiredPermissions: ["terminal.run"],
    executionTarget: "local_process",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["local_process"],
    outputSchema: OBJECT,
    verificationReference: "exit_code_not_sufficient",
  },
  "guideline.check": {
    inputSchema: OBJECT,
    requiredPermissions: ["action.verify"],
    executionTarget: "hub_action",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["action_manifest"],
    outputSchema: OBJECT,
    verificationReference: "guideline",
  },
  "action.verify": {
    inputSchema: OBJECT,
    requiredPermissions: ["action.verify"],
    executionTarget: "hub_action",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["action_manifest", "evidence"],
    outputSchema: OBJECT,
    verificationReference: "evidence_required",
  },
  "release.prepare": {
    inputSchema: OBJECT,
    requiredPermissions: ["release.prepare"],
    executionTarget: "hub_action",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["verified_action"],
    outputSchema: OBJECT,
    verificationReference: "evidence_required",
  },
  "task.update_plan": {
    inputSchema: {
      type: "object",
      properties: { steps: { type: "array" } },
      required: ["steps"],
      additionalProperties: true,
    },
    requiredPermissions: ["task.control"],
    executionTarget: "task_state",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: [],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "task.ask_user": {
    inputSchema: {
      type: "object",
      properties: { question: { type: "string" } },
      required: ["question"],
      additionalProperties: false,
    },
    requiredPermissions: ["user.approval"],
    executionTarget: "task_state",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["user_approval"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "browser.launch": {
    inputSchema: OBJECT,
    requiredPermissions: ["browser.control"],
    executionTarget: "browser",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["browser_runtime"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
  "git.rollback": {
    inputSchema: OBJECT,
    requiredPermissions: ["git.write", "user.approval"],
    executionTarget: "studio_workspace",
    harnessReference: "studio_agent_harness",
    runtimeRequirements: ["user_approval"],
    outputSchema: OBJECT,
    verificationReference: null,
  },
};

const DEFAULT_META: Omit<ToolCallingSpec, "toolId" | "name" | "description" | "shipped"> = {
  inputSchema: OBJECT,
  requiredPermissions: ["project.read"],
  executionTarget: "studio_workspace",
  harnessReference: "studio_agent_harness",
  runtimeRequirements: [],
  outputSchema: OBJECT,
  verificationReference: null,
};

function typeOk(value: unknown, schema: JsonSchemaLite): boolean {
  if (!schema.type) return true;
  if (schema.type === "object") return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (schema.type === "array") return Array.isArray(value);
  if (schema.type === "string") return typeof value === "string";
  if (schema.type === "number") return typeof value === "number" && Number.isFinite(value);
  if (schema.type === "boolean") return typeof value === "boolean";
  return true;
}

export function validateToolInput(
  schema: JsonSchemaLite,
  input: Record<string, unknown>,
): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!typeOk(input, schema)) {
    return { ok: false, errors: ["input must be an object"] };
  }
  for (const key of schema.required ?? []) {
    if (input[key] === undefined || input[key] === null || input[key] === "") {
      errors.push(`missing required field: ${key}`);
    }
  }
  if (schema.properties) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (input[key] === undefined) continue;
      if (!typeOk(input[key], prop)) errors.push(`invalid type for ${key}`);
      if (prop.enum && !prop.enum.includes(input[key] as never)) errors.push(`invalid enum for ${key}`);
    }
  }
  if (schema.additionalProperties === false && schema.properties) {
    for (const key of Object.keys(input)) {
      if (!(key in schema.properties)) errors.push(`unexpected field: ${key}`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

export function getToolCallingSpec(
  toolId: string,
  catalogEntry?: { name: AgentToolName; description: string; shipped: boolean },
): ToolCallingSpec | null {
  if (!catalogEntry) return null;
  const meta = SPECS[catalogEntry.name] ?? DEFAULT_META;
  return {
    toolId: catalogEntry.name,
    name: catalogEntry.name,
    description: catalogEntry.description,
    shipped: catalogEntry.shipped,
    ...meta,
  };
}

export function buildToolCallingSpec(
  entry: { name: AgentToolName; description: string; shipped: boolean },
): ToolCallingSpec {
  const meta = SPECS[entry.name] ?? DEFAULT_META;
  return {
    toolId: entry.name,
    name: entry.name,
    description: entry.description,
    shipped: entry.shipped,
    ...meta,
  };
}

export function summarizeToolInput(input: Record<string, unknown>): string {
  const keys = Object.keys(input).sort().slice(0, 8);
  const parts = keys.map((key) => {
    const value = input[key];
    if (typeof value === "string") return `${key}=${value.slice(0, 48)}`;
    if (typeof value === "number" || typeof value === "boolean") return `${key}=${value}`;
    return `${key}=[${typeof value}]`;
  });
  return parts.join(" ") || "(empty)";
}
