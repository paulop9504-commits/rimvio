import { NetworkError } from "@/lib/action-platform/action-network/errors";
import type { NetworkActor, NetworkRole } from "@/lib/action-platform/action-network/types";

function idList(name: string): Set<string> {
  return new Set(
    (process.env[name] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

export function rolesForUser(userId: string): NetworkRole[] {
  const roles: NetworkRole[] = ["user"];
  if (idList("RIMVIO_NETWORK_REVIEWER_IDS").has(userId)) roles.push("reviewer");
  if (idList("RIMVIO_NETWORK_OPERATOR_IDS").has(userId)) roles.push("operator");
  return roles;
}

export function hasRole(actor: NetworkActor, role: NetworkRole): boolean {
  return actor.roles.includes(role);
}

export function requireRole(actor: NetworkActor, ...roles: NetworkRole[]): void {
  if (!roles.some((role) => hasRole(actor, role))) {
    throw new NetworkError("forbidden", `requires role: ${roles.join(" or ")}`);
  }
}

/**
 * Resolve the caller. Production path = Supabase session (getAuthUserId). Studio / platform routes had no
 * identity before Phase 14, so anything that is not an authenticated user is a 401 here.
 *
 * A header-based actor exists for local development and tests ONLY: it needs RIMVIO_NETWORK_DEV_ACTOR=1
 * and is ignored when NODE_ENV=production.
 */
export async function resolveNetworkActor(request?: Request): Promise<NetworkActor> {
  if (process.env.RIMVIO_NETWORK_DEV_ACTOR === "1" && process.env.NODE_ENV !== "production") {
    const header = request?.headers.get("x-rimvio-dev-actor")?.trim();
    if (header) {
      const [userId, extra] = header.split(":");
      if (userId) {
        const roles = new Set<NetworkRole>(rolesForUser(userId));
        for (const role of (extra ?? "").split(",")) {
          if (role === "reviewer" || role === "operator") roles.add(role);
        }
        return { userId, roles: [...roles] };
      }
    }
  }
  const { getAuthUserId } = await import("@/lib/auth/session");
  const userId = await getAuthUserId().catch(() => null);
  if (!userId) throw new NetworkError("unauthenticated", "sign in required");
  return { userId, roles: rolesForUser(userId) };
}
