/**
 * Main vs Hub surface boundary (P0).
 * Main Agent — Globe · Context Workspace · Field · Trip Assistant.
 * Hub Agent — Creator publish, Capability build, Platform Operator (rimvio.com).
 */

export const MAIN_AGENT_SURFACE_PREFIXES = [
  "/",
  "/field",
  "/now",
  "/stack",
  "/inbox",
  "/peers",
  "/share",
] as const;

export const HUB_AGENT_SURFACE_PREFIXES = [
  "/hub",
  "/developer",
  "/capabilities",
  "/registry",
  "/creator",
  "/workspace",
  "/join",
  "/runs",
  "/actions",
] as const;

export type RimvioAgentSurface = "main" | "hub" | "unknown";

export function classifyAgentSurface(pathname: string): RimvioAgentSurface {
  const path = pathname.trim() || "/";
  if (HUB_AGENT_SURFACE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) {
    return "hub";
  }
  if (MAIN_AGENT_SURFACE_PREFIXES.some((p) => path === p || (p !== "/" && path.startsWith(`${p}/`)))) {
    return "main";
  }
  if (path === "/") {
    return "main";
  }
  return "unknown";
}
