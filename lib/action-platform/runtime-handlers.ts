import type { ActionManifest, CheckResult } from "@/lib/action-platform/types";

/**
 * Runtime-side Action handlers (NOT Agent Core).
 * Hub Manifest selects the Action; Runtime looks up a registered handler by Action id.
 * Registering a Manifest alone does not invent execution code — a handler must be registered here.
 */

export type RegisteredHandlerResult = {
  output: Record<string, unknown>;
  logs: string[];
  checks: CheckResult[];
};

export type RegisteredActionHandler = (args: {
  manifest: ActionManifest;
  input: Record<string, unknown>;
  executionId: string;
}) => Promise<RegisteredHandlerResult>;

const HANDLERS = new Map<string, RegisteredActionHandler>();

export function registerActionHandler(actionId: string, handler: RegisteredActionHandler): void {
  HANDLERS.set(actionId, handler);
}

export function unregisterActionHandler(actionId: string): void {
  HANDLERS.delete(actionId);
}

export function getActionHandler(actionId: string): RegisteredActionHandler | null {
  return HANDLERS.get(actionId) ?? null;
}

export function listRegisteredActionHandlerIds(): string[] {
  return [...HANDLERS.keys()].sort();
}

export function clearActionHandlers(): void {
  HANDLERS.clear();
}
