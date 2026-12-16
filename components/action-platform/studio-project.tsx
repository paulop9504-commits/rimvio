"use client";

import { useEffect, useState } from "react";
import { StudioSupplyDesk } from "@/components/action-platform/studio-supply-desk";
import { StudioWorkspace } from "@/components/action-platform/studio/StudioWorkspace";

export function StudioProject({ projectId }: { projectId: string }) {
  const [surface, setSurface] = useState<"workspace" | "desk">("workspace");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = sessionStorage.getItem(`rimvio-studio-surface-${projectId}`);
    setSurface(stored === "desk" ? "desk" : "workspace");
    setReady(true);
  }, [projectId]);

  useEffect(() => {
    if (!ready) return;
    sessionStorage.setItem(`rimvio-studio-surface-${projectId}`, surface);
  }, [projectId, ready, surface]);

  if (!ready) return <div className="h-dvh bg-[#0b0b0f]" />;
  if (surface === "desk") {
    return <StudioSupplyDesk projectId={projectId} onOpenIde={() => setSurface("workspace")} />;
  }
  return <StudioWorkspace projectId={projectId} onOpenDesk={() => setSurface("desk")} />;
}
