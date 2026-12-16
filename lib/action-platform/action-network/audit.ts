import { redactObject } from "@/lib/action-platform/knowledge-learning/redact";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { NetworkRole } from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

export type AuditActor = { id: string; role: NetworkRole };

/**
 * Append-only audit row. Detail is masked (secrets / PII) before it is stored, and audit rows are
 * never deleted: investigation history and evidence references stay for the life of the ledger.
 */
export async function writeAudit(
  store: NetworkStore,
  input: {
    actor: AuditActor;
    event: string;
    entityType: string;
    entityId: string;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  await store.insert("auditLog", {
    id: newId("aud"),
    at: new Date().toISOString(),
    actorId: input.actor.id,
    actorRole: input.actor.role,
    event: input.event,
    entityType: input.entityType,
    entityId: input.entityId,
    detail: redactObject(input.detail ?? {}) as Record<string, unknown>,
  });
}

export async function listAudit(store: NetworkStore, entityType: string, entityId: string) {
  return store.find("auditLog", { entityType, entityId }, { orderBy: "at" });
}
