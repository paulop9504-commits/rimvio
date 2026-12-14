/**
 * File-store / API actor checks — complements Postgres RLS.
 * Never trust body.actorId alone for ownership mutations when a session exists;
 * guest/dev paths may pass explicit actorId until auth is wired.
 */

export function assertActorOwns(input: {
  actorId: string;
  ownerId: string;
  allowSystem?: boolean;
}): { ok: true } | { ok: false; reason: "forbidden" } {
  const actor = input.actorId.trim();
  const owner = input.ownerId.trim();
  if (!actor || !owner) return { ok: false, reason: "forbidden" };
  if (input.allowSystem && actor === "system") return { ok: true };
  if (actor === owner) return { ok: true };
  return { ok: false, reason: "forbidden" };
}

/** Inquiry list must be scoped — no global dump. */
export function assertInquiryListScoped(filter: {
  resourceId?: string;
  inquirerId?: string;
  creatorId?: string;
}): { ok: true } | { ok: false; reason: "scope_required" } {
  if (filter.resourceId || filter.inquirerId || filter.creatorId) return { ok: true };
  return { ok: false, reason: "scope_required" };
}
