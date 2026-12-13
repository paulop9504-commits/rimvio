"use client";

import { useCallback, useEffect, useState } from "react";
import {
  readWorkspaceUiMode,
  subscribeWorkspaceUiMode,
  writeWorkspaceUiMode,
  type WorkspaceUiMode,
} from "@/lib/platform-workspace";

export function useWorkspaceUiMode(contextEventId: string | null | undefined) {
  const [mode, setMode] = useState<WorkspaceUiMode>("discover");

  useEffect(() => {
    const id = contextEventId?.trim();
    if (!id) {
      setMode("discover");
      return;
    }
    setMode(readWorkspaceUiMode(id));
    return subscribeWorkspaceUiMode((detail) => {
      if (detail.contextEventId === id) {
        setMode(detail.mode);
      }
    });
  }, [contextEventId]);

  const setUiMode = useCallback(
    (next: WorkspaceUiMode) => {
      const id = contextEventId?.trim();
      if (!id) return;
      writeWorkspaceUiMode(id, next);
      setMode(next);
    },
    [contextEventId],
  );

  return { mode, setUiMode };
}
