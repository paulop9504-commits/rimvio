"use client";

import { useState } from "react";
import { StudioIde } from "@/components/action-platform/studio/StudioIde";
import { StudioSupplyDesk } from "@/components/action-platform/studio-supply-desk";

export function StudioProject({ projectId }: { projectId: string }) {
  const [ide, setIde] = useState(false);
  if (ide) {
    return (
      <div className="flex h-dvh flex-col bg-[#0e0e13]">
        <button type="button" className="h-9 px-4 text-left text-sm text-zinc-300" onClick={() => setIde(false)}>
          대화로
        </button>
        <div className="min-h-0 flex-1">
          <StudioIde projectId={projectId} />
        </div>
      </div>
    );
  }
  return <StudioSupplyDesk projectId={projectId} onOpenIde={() => setIde(true)} />;
}
