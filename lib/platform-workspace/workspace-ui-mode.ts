/**
 * Platform Workspace surface mode — discover → detail → transaction (same session).
 */

export const WORKSPACE_UI_MODES = [
  "discover",
  "detail",
  "transaction",
] as const;

export type WorkspaceUiMode = (typeof WORKSPACE_UI_MODES)[number];

export const WORKSPACE_TRANSACTION_STEPS = [
  "room",
  "guest",
  "payment",
  "complete",
] as const;

export type WorkspaceTransactionStep =
  (typeof WORKSPACE_TRANSACTION_STEPS)[number];

export type WorkspaceTransactionDraft = {
  readonly step: WorkspaceTransactionStep;
  readonly guestName: string;
  readonly guestEmail: string;
  readonly guestPhone: string;
  readonly requestNote: string;
  readonly paymentMethod: "card" | "paypal" | "apple_pay";
};

const MODE_PREFIX = "rimvio.workspace-ui-mode.v1";
const TX_PREFIX = "rimvio.workspace-tx-draft.v1";

function storageKey(prefix: string, contextEventId: string): string {
  return `${prefix}:${contextEventId.trim()}`;
}

export function readWorkspaceUiMode(contextEventId: string): WorkspaceUiMode {
  if (typeof window === "undefined") {
    return "discover";
  }
  try {
    const raw = sessionStorage.getItem(storageKey(MODE_PREFIX, contextEventId));
    if (raw === "detail" || raw === "transaction") {
      return raw;
    }
  } catch {
    // ignore
  }
  return "discover";
}

export function writeWorkspaceUiMode(
  contextEventId: string,
  mode: WorkspaceUiMode,
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    sessionStorage.setItem(storageKey(MODE_PREFIX, contextEventId), mode);
  } catch {
    // ignore
  }
  window.dispatchEvent(
    new CustomEvent("rimvio:workspace-ui-mode", {
      detail: { contextEventId, mode },
    }),
  );
}

export function subscribeWorkspaceUiMode(
  listener: (detail: { contextEventId: string; mode: WorkspaceUiMode }) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handler = (event: Event) => {
    listener(
      (event as CustomEvent<{ contextEventId: string; mode: WorkspaceUiMode }>)
        .detail,
    );
  };
  window.addEventListener("rimvio:workspace-ui-mode", handler);
  return () => window.removeEventListener("rimvio:workspace-ui-mode", handler);
}

export function defaultTransactionDraft(): WorkspaceTransactionDraft {
  return {
    step: "guest",
    guestName: "",
    guestEmail: "",
    guestPhone: "",
    requestNote: "",
    paymentMethod: "card",
  };
}

export function readWorkspaceTransactionDraft(
  contextEventId: string,
): WorkspaceTransactionDraft {
  if (typeof window === "undefined") {
    return defaultTransactionDraft();
  }
  try {
    const raw = sessionStorage.getItem(storageKey(TX_PREFIX, contextEventId));
    if (!raw) {
      return defaultTransactionDraft();
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceTransactionDraft>;
    return { ...defaultTransactionDraft(), ...parsed };
  } catch {
    return defaultTransactionDraft();
  }
}

export function writeWorkspaceTransactionDraft(
  contextEventId: string,
  draft: WorkspaceTransactionDraft,
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    sessionStorage.setItem(
      storageKey(TX_PREFIX, contextEventId),
      JSON.stringify(draft),
    );
  } catch {
    // ignore
  }
  window.dispatchEvent(
    new CustomEvent("rimvio:workspace-tx-draft", {
      detail: { contextEventId },
    }),
  );
}

export function subscribeWorkspaceTransactionDraft(
  listener: (contextEventId: string) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handler = (event: Event) => {
    const id = (event as CustomEvent<{ contextEventId: string }>).detail
      ?.contextEventId;
    if (id) {
      listener(id);
    }
  };
  window.addEventListener("rimvio:workspace-tx-draft", handler);
  return () => window.removeEventListener("rimvio:workspace-tx-draft", handler);
}
