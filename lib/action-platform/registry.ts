import path from "node:path";
import { BUILTIN_ACTIONS } from "@/lib/action-platform/builtins";
import { listChildDirs, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import type { ActionManifest } from "@/lib/action-platform/types";
import { validateActionManifest } from "@/lib/action-platform/validate";

/**
 * Registry port — Agent / Discovery talk to this contract only.
 * File-backed today; DB-backed Hub is explicitly not wired yet.
 */
export type ActionRegistryPort = {
  listActions(): Promise<ActionManifest[]>;
  getAction(id: string): Promise<ActionManifest | null>;
  publishAction(manifest: ActionManifest): Promise<void>;
};

/**
 * Postgres Hub registry — dual-write helper is wired (`syncActionManifestToPostgres`).
 * Live reads remain file SSOT until Supabase project is ACTIVE + service_role present.
 */
export const DB_ACTION_REGISTRY = {
  implemented: false as const,
  dualWrite: true as const,
  reason:
    "Action dual-write ready via syncActionManifestToPostgres; live list/get still file SSOT (PG project deferred).",
};

function actionDir(id: string): string {
  return path.join(platformRoot(), "registry", safeSegment(id));
}

export function listBuiltinActions(): ActionManifest[] {
  return BUILTIN_ACTIONS.map((action) => structuredClone(action));
}

export async function listPublishedActions(): Promise<ActionManifest[]> {
  const root = path.join(platformRoot(), "registry");
  const ids = await listChildDirs(root);
  const actions: ActionManifest[] = [];
  for (const id of ids) {
    const latest = await readJson<ActionManifest>(path.join(root, id, "latest.json"));
    const parsed = latest ? validateActionManifest(latest) : null;
    if (parsed?.ok) actions.push(parsed.manifest);
  }
  return actions;
}

export type ActionDeployment = "published" | "disabled" | "deleted";

export async function listActions(): Promise<ActionManifest[]> {
  const published = await listPublishedActions();
  const builtinIds = new Set(BUILTIN_ACTIONS.map((action) => action.id));
  return [...listBuiltinActions(), ...published.filter((action) => !builtinIds.has(action.id))];
}

async function readDeployment(id: string): Promise<ActionDeployment> {
  const raw = await readJson<{ status?: string }>(path.join(actionDir(id), "deployment.json"));
  if (raw?.status === "disabled" || raw?.status === "deleted" || raw?.status === "published") {
    return raw.status;
  }
  return "published";
}

/** Hub deployment gate. Builtin seeds stay in code; only `published` is executable. */
export async function getActionDeployment(id: string): Promise<ActionDeployment> {
  return readDeployment(id);
}

export async function setActionDeployment(id: string, status: ActionDeployment): Promise<void> {
  const manifest = await getAction(id);
  if (!manifest) throw new Error("Hub Registry에 없는 Action입니다.");
  await writeJson(path.join(actionDir(id), "deployment.json"), {
    status,
    actionId: id,
    at: new Date().toISOString(),
  });
  const { uninstallReleasePackageRuntime, installReleasePackageRuntime } = await import(
    "@/lib/action-platform/release-package"
  );
  if (status === "published") {
    try {
      await installReleasePackageRuntime(id, manifest.version);
    } catch {
      /* package optional for builtins / fixture-only Actions */
    }
  } else {
    await uninstallReleasePackageRuntime(id);
  }
}

export async function listExecutableActions(): Promise<ActionManifest[]> {
  const all = await listActions();
  const executable: ActionManifest[] = [];
  const seen = new Set<string>();
  for (const action of all) {
    if ((await readDeployment(action.id)) === "published") {
      executable.push(action);
      seen.add(action.id);
    }
  }
  // Desktop / local-first: Local Hub overlays Cloud for Discovery + execute
  const { listExecutableLocalHubActions, shouldIncludeLocalHub } = await import(
    "@/lib/action-platform/hybrid/local-hub"
  );
  if (shouldIncludeLocalHub()) {
    for (const local of await listExecutableLocalHubActions()) {
      if (seen.has(local.id)) {
        const idx = executable.findIndex((row) => row.id === local.id);
        if (idx >= 0) executable[idx] = local;
      } else {
        executable.push(local);
        seen.add(local.id);
      }
    }
  }
  return executable;
}

export async function listInactiveActions(): Promise<
  Array<{ action: ActionManifest; deployment: "disabled" | "deleted" }>
> {
  const all = await listActions();
  const inactive: Array<{ action: ActionManifest; deployment: "disabled" | "deleted" }> = [];
  const seen = new Set<string>();
  for (const action of all) {
    const deployment = await readDeployment(action.id);
    if (deployment === "disabled" || deployment === "deleted") {
      inactive.push({ action, deployment });
      seen.add(action.id);
    }
  }
  const { listLocalHubActions, shouldIncludeLocalHub } = await import(
    "@/lib/action-platform/hybrid/local-hub"
  );
  if (shouldIncludeLocalHub()) {
    for (const row of await listLocalHubActions()) {
      if (row.deployment === "disabled" && !seen.has(row.actionId)) {
        inactive.push({ action: row.manifest, deployment: "disabled" });
      }
    }
  }
  return inactive;
}

export async function getAction(id: string): Promise<ActionManifest | null> {
  const builtin = BUILTIN_ACTIONS.find((action) => action.id === id);
  if (builtin) return structuredClone(builtin);
  const latest = await readJson<ActionManifest>(path.join(actionDir(id), "latest.json"));
  const parsed = latest ? validateActionManifest(latest) : null;
  if (parsed?.ok) return parsed.manifest;

  const { getLocalHubEntry, shouldIncludeLocalHub } = await import(
    "@/lib/action-platform/hybrid/local-hub"
  );
  if (shouldIncludeLocalHub()) {
    const local = await getLocalHubEntry(id);
    if (local) return structuredClone(local.manifest);
  }
  return null;
}

/** Agent execution lookup — unpublished / disabled / deleted return null. */
export async function getExecutableAction(id: string): Promise<ActionManifest | null> {
  const { getLocalHubEntry, shouldIncludeLocalHub } = await import(
    "@/lib/action-platform/hybrid/local-hub"
  );
  if (shouldIncludeLocalHub()) {
    const local = await getLocalHubEntry(id);
    if (local) {
      return local.deployment === "published" ? structuredClone(local.manifest) : null;
    }
  }
  if ((await readDeployment(id)) !== "published") return null;
  const builtin = BUILTIN_ACTIONS.find((action) => action.id === id);
  if (builtin) return structuredClone(builtin);
  const latest = await readJson<ActionManifest>(path.join(actionDir(id), "latest.json"));
  const parsed = latest ? validateActionManifest(latest) : null;
  return parsed?.ok ? parsed.manifest : null;
}

export async function publishAction(manifest: ActionManifest): Promise<void> {
  if (BUILTIN_ACTIONS.some((action) => action.id === manifest.id)) {
    throw new Error("기본 Action id는 덮어쓸 수 없습니다. setActionDeployment로 배포 상태만 바꿉니다.");
  }
  const dir = actionDir(manifest.id);
  await writeJson(path.join(dir, `${manifest.version}.json`), manifest);
  await writeJson(path.join(dir, "latest.json"), manifest);
  await writeJson(path.join(dir, "deployment.json"), {
    status: "published",
    actionId: manifest.id,
    at: new Date().toISOString(),
  });
  // Best-effort PG dual-write — never fail file publish.
  try {
    const { syncActionManifestToPostgres } = await import("@/lib/hub-resource-db/sync");
    await syncActionManifestToPostgres(manifest, "published");
  } catch {
    /* file SSOT */
  }
}

/** Default Hub Registry: builtins + local file store (not a live DB). */
export const fileActionRegistry: ActionRegistryPort = {
  listActions,
  getAction,
  publishAction,
};

/** In-memory mock registry for tests — fixture catalog only, no disk publish. */
export function createMemoryActionRegistry(seed: ActionManifest[] = listBuiltinActions()): ActionRegistryPort {
  const byId = new Map(seed.map((action) => [action.id, structuredClone(action)]));
  return {
    async listActions() {
      return [...byId.values()].map((action) => structuredClone(action));
    },
    async getAction(id) {
      const hit = byId.get(id);
      return hit ? structuredClone(hit) : null;
    },
    async publishAction(manifest) {
      const parsed = validateActionManifest(manifest);
      if (!parsed.ok) throw new Error(parsed.errors.join("; "));
      byId.set(manifest.id, structuredClone(parsed.manifest));
    },
  };
}
