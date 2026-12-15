import { normalizeTags } from "@/lib/action-platform/discovery-embed";
import type { ActionManifest, ActionStep, JsonSchema, VerificationRuleName } from "@/lib/action-platform/types";

const RULES: VerificationRuleName[] = [
  "file_exists",
  "output_schema",
  "min_rows",
  "columns",
  "lowest_price",
  "runtime_accepted",
  "live_quotes",
  "companies_covered",
];

const SECRET = /sk_live|sk-|api[_-]?key\s*[:=]|BEGIN (RSA |OPENSSH )?PRIVATE KEY/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function schemaErrors(label: string, value: unknown): string[] {
  if (!isObject(value) || value.type !== "object" || !isObject(value.properties)) {
    return [`${label} must be an object schema`];
  }
  const schema = value as JsonSchema;
  const errors: string[] = [];
  for (const key of schema.required ?? []) {
    if (!schema.properties[key]) errors.push(`${label} required field "${key}" is missing from properties`);
  }
  return errors;
}

function stepErrors(steps: unknown): string[] {
  if (!Array.isArray(steps) || steps.length === 0) return ["steps must be a non-empty array"];
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const step of steps) {
    if (!isObject(step) || typeof step.id !== "string" || typeof step.type !== "string") {
      errors.push("each step needs id and type");
      continue;
    }
    if (ids.has(step.id)) errors.push(`duplicate step id ${step.id}`);
    ids.add(step.id);
    if (step.type === "emit_table") {
      if (typeof step.fixtureId !== "string" || typeof step.title !== "string") {
        errors.push(`emit_table ${step.id} needs fixtureId and title`);
      }
    } else if (step.type === "write_xlsx") {
      if (typeof step.from !== "string" || typeof step.filename !== "string" || !step.filename.endsWith(".xlsx")) {
        errors.push(`write_xlsx ${step.id} needs from and a .xlsx filename`);
      }
    } else if (step.type === "windows_shutdown") {
      if (typeof step.delaySeconds !== "number" || step.delaySeconds < 30 || step.delaySeconds > 600) {
        errors.push(`windows_shutdown ${step.id} needs delaySeconds 30..600 (MVP uses fixed OS args)`);
      }
    } else if (step.type === "stock_brief") {
      if (typeof step.filename !== "string" || !step.filename.endsWith(".xlsx")) {
        errors.push(`stock_brief ${step.id} needs a .xlsx filename`);
      }
    } else if (step.type === "invoke_registered") {
      // handler is registered at Runtime by Action id — no extra step fields
    } else if (step.type === "write_workspace_file") {
      if (typeof step.relativePath !== "string" || !step.relativePath.trim()) {
        errors.push(`write_workspace_file ${step.id} needs relativePath`);
      } else if (
        step.relativePath.includes("..") ||
        step.relativePath.startsWith("/") ||
        step.relativePath.includes("\\") ||
        /^[a-zA-Z]:/.test(step.relativePath)
      ) {
        errors.push(`write_workspace_file ${step.id} path must be relative sandbox path (no .. or absolute)`);
      }
    } else {
      errors.push(`unknown step type on ${step.id}`);
    }
  }
  if (Array.isArray(steps)) {
    for (const step of steps) {
      if (isObject(step) && step.type === "write_xlsx" && typeof step.from === "string" && !ids.has(step.from)) {
        errors.push(`write_xlsx ${String(step.id)} references missing step ${step.from}`);
      }
    }
  }
  return errors;
}

export function validateActionManifest(
  value: unknown,
): { ok: true; manifest: ActionManifest } | { ok: false; errors: string[] } {
  if (!isObject(value)) return { ok: false, errors: ["manifest must be an object"] };
  const errors: string[] = [];
  const required = [
    "id",
    "name",
    "version",
    "description",
    "category",
    "intent",
    "tags",
    "inputSchema",
    "outputSchema",
    "preconditions",
    "steps",
    "effects",
    "permissions",
    "runtimeRequirements",
    "verification",
    "recovery",
    "evidence",
    "dependencies",
    "metadata",
  ];
  for (const key of required) {
    if (!(key in value)) errors.push(`missing ${key}`);
  }
  if (typeof value.id !== "string" || !/^[a-z][a-z0-9._-]{2,96}$/.test(value.id)) {
    errors.push("id must be a lowercase slug");
  }
  if (typeof value.version !== "string" || !/^\d+\.\d+\.\d+$/.test(value.version)) {
    errors.push("version must be semver");
  }
  if (typeof value.name !== "string" || value.name.trim().length < 2) errors.push("name is required");
  if (typeof value.description !== "string" || value.description.trim().length < 12) {
    errors.push("description must be at least 12 characters");
  }
  errors.push(...schemaErrors("inputSchema", value.inputSchema));
  errors.push(...schemaErrors("outputSchema", value.outputSchema));
  errors.push(...stepErrors(value.steps));
  if (!Array.isArray(value.preconditions) || !Array.isArray(value.effects) || !Array.isArray(value.dependencies)) {
    errors.push("preconditions, effects, and dependencies must be arrays");
  }
  if (!Array.isArray(value.tags)) {
    errors.push("tags must be an array");
  } else {
    const tags = normalizeTags(value.tags);
    if (tags.length === 0) errors.push("tags must include at least one valid lowercase slug");
    if (value.tags.length > 24) errors.push("tags max 24");
    if (tags.length !== value.tags.length) {
      errors.push("tags must be unique lowercase slugs (a-z, 0-9, _, -)");
    }
  }
  if (!Array.isArray(value.permissions)) errors.push("permissions must be an array");
  if (value.role !== undefined) {
    const roles = ["data_access", "transform", "compute", "create", "interact", "verify", "recover"];
    if (!roles.includes(String(value.role))) {
      errors.push("role must be data_access|transform|compute|create|interact|verify|recover");
    }
  }
  if (!isObject(value.runtimeRequirements) || typeof value.runtimeRequirements.network !== "boolean") {
    errors.push("runtimeRequirements.network is required");
  } else if (
    !["fixture", "api", "browser", "windows-local", "macos-local", "file", "code"].includes(
      String(value.runtimeRequirements.adapter),
    )
  ) {
    errors.push(
      "runtime adapter must be fixture, api, browser, windows-local, macos-local, file, or code",
    );
  }
  if (value.platforms !== undefined) {
    if (!Array.isArray(value.platforms) || value.platforms.length === 0) {
      errors.push("platforms must be a non-empty array when present");
    } else {
      const allowed = new Set(["windows", "macos", "cross-platform"]);
      for (const tag of value.platforms) {
        if (!allowed.has(String(tag))) {
          errors.push(`unknown platforms tag ${String(tag)}`);
        }
      }
    }
  }
  if (!isObject(value.verification) || !Array.isArray(value.verification.rules) || value.verification.rules.length === 0) {
    errors.push("verification.rules is required");
  } else {
    for (const rule of value.verification.rules) {
      if (!RULES.includes(rule as VerificationRuleName)) errors.push(`unknown verification rule ${String(rule)}`);
    }
  }
  if (value.executionPolicy !== undefined) {
    errors.push(...executionPolicyErrors(value.executionPolicy));
  }
  if (!isObject(value.recovery) || typeof value.recovery.strategy !== "string") {
    errors.push("recovery.strategy is required");
  } else if (
    typeof value.recovery.maxAttempts !== "number" ||
    value.recovery.maxAttempts < 1 ||
    value.recovery.maxAttempts > 3
  ) {
    errors.push("recovery.maxAttempts must be 1..3");
  }
  if (!isObject(value.evidence) || !Array.isArray(value.evidence.required)) {
    errors.push("evidence.required is required");
  } else {
    const req = value.evidence.required as string[];
    if (!req.includes("artifact_sha256") && !req.includes("runtime_result")) {
      errors.push("evidence.required must include artifact_sha256 or runtime_result");
    }
  }
  if (!isObject(value.metadata) || typeof value.metadata.creatorId !== "string") {
    errors.push("metadata.creatorId is required");
  } else {
    if (value.metadata.dataMode !== "fixture" && value.metadata.dataMode !== "live") {
      errors.push("metadata.dataMode must be fixture or live");
    }
    if (!isObject(value.metadata.testInput)) errors.push("metadata.testInput is required");
    if (typeof value.metadata.minRows !== "number" || value.metadata.minRows < 0) {
      errors.push("metadata.minRows must be >= 0");
    }
    if (
      value.metadata.discoverySynonyms !== undefined &&
      (!Array.isArray(value.metadata.discoverySynonyms) ||
        value.metadata.discoverySynonyms.some((item: unknown) => typeof item !== "string"))
    ) {
      errors.push("metadata.discoverySynonyms must be string[] when set");
    }
  }
  const raw = JSON.stringify(value);
  if (SECRET.test(raw)) errors.push("manifest contains a secret-like value");
  if (errors.length > 0) return { ok: false, errors };
  const manifest = value as unknown as ActionManifest;
  manifest.tags = normalizeTags(manifest.tags);
  return { ok: true, manifest };
}

function executionPolicyErrors(value: unknown): string[] {
  if (!isObject(value)) return ["executionPolicy must be an object"];
  const errors: string[] = [];
  const idempotency = new Set(["idempotent", "conditionally_idempotent", "non_idempotent", "unknown"]);
  const retryPolicy = new Set([
    "never",
    "safe_retry",
    "retry_after_verification",
    "user_approval_required",
    "recovery_only",
  ]);
  const sideEffect = new Set(["none", "local", "external"]);
  const guarantee = new Set(["at_most_once", "at_least_once", "effectively_once", "unknown"]);
  if (!idempotency.has(String(value.idempotency))) errors.push("executionPolicy.idempotency is invalid");
  if (!retryPolicy.has(String(value.retryPolicy))) errors.push("executionPolicy.retryPolicy is invalid");
  if (!sideEffect.has(String(value.sideEffectLevel))) errors.push("executionPolicy.sideEffectLevel is invalid");
  if (!guarantee.has(String(value.executionGuarantee))) {
    errors.push("executionPolicy.executionGuarantee is invalid");
  }
  if (value.timeoutMs !== undefined) {
    const timeoutMs = Number(value.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 300_000) {
      errors.push("executionPolicy.timeoutMs must be 1000..300000");
    }
  }
  return errors;
}

export function isWriteStep(step: ActionStep): step is Extract<ActionStep, { type: "write_xlsx" }> {
  return step.type === "write_xlsx";
}

/** Block Runtime when required Input Schema fields are missing or mistyped. */
export function validateActionInput(
  manifest: ActionManifest,
  input: Record<string, unknown>,
): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const required = manifest.inputSchema.required ?? [];
  for (const key of required) {
    const spec = manifest.inputSchema.properties[key];
    const value = input[key];
    if (value === undefined || value === null || value === "") {
      errors.push(`input.${key} is required`);
      continue;
    }
    if (spec?.type === "string" && typeof value !== "string") errors.push(`input.${key} must be a string`);
    if (spec?.type === "number" && typeof value !== "number") errors.push(`input.${key} must be a number`);
    if (spec?.type === "boolean" && typeof value !== "boolean") errors.push(`input.${key} must be a boolean`);
    if (spec?.type === "array" && !Array.isArray(value)) errors.push(`input.${key} must be an array`);
  }
  for (const [key, value] of Object.entries(input)) {
    const spec = manifest.inputSchema.properties[key];
    if (!spec) continue;
    if (value === undefined || value === null) continue;
    if (spec.type === "string" && typeof value !== "string") errors.push(`input.${key} must be a string`);
    if (spec.type === "number" && typeof value !== "number") errors.push(`input.${key} must be a number`);
    if (spec.type === "boolean" && typeof value !== "boolean") errors.push(`input.${key} must be a boolean`);
    if (spec.type === "array" && !Array.isArray(value)) errors.push(`input.${key} must be an array`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}
