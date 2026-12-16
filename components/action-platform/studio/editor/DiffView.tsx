"use client";

import dynamic from "next/dynamic";
import { languageFromPath } from "@/components/action-platform/studio/types/studio-ui";

const MonacoDiff = dynamic(() => import("@monaco-editor/react").then((mod) => mod.DiffEditor), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center bg-[#0b0b0f] text-xs text-zinc-500">차이를 불러오는 중</div>
  ),
});

export function DiffView({ path, before, after }: { path: string; before: string; after: string }) {
  const language = languageFromPath(path || "file.txt");
  return (
    <div className="min-h-0 flex-1">
      <MonacoDiff
        height="100%"
        theme="vs-dark"
        language={language}
        original={before}
        modified={after}
        options={{
          fontSize: 12,
          minimap: { enabled: false },
          readOnly: true,
          renderSideBySide: true,
          automaticLayout: true,
          scrollBeyondLastLine: false,
        }}
      />
    </div>
  );
}
