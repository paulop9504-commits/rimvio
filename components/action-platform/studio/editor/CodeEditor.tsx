"use client";

import dynamic from "next/dynamic";
import { languageFromPath } from "@/components/action-platform/studio/types/studio-ui";

const Monaco = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center bg-[#0b0b0f] text-xs text-zinc-500">Loading editor…</div>
  ),
});

export function CodeEditor({
  path,
  value,
  onChange,
  onSelection,
  onReady,
}: {
  path: string;
  value: string;
  onChange: (next: string) => void;
  onSelection?: (text: string) => void;
  onReady?: (api: { find: () => void }) => void;
}) {
  const language = languageFromPath(path || "file.txt");

  if (!path) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#0b0b0f] px-6 text-center text-xs text-zinc-500">
        파일을 열거나 AI에게 Action 개발을 요청하세요.
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1">
      <Monaco
        height="100%"
        theme="vs-dark"
        language={language}
        path={path}
        value={value}
        onChange={(next) => onChange(next ?? "")}
        onMount={(editor) => {
          onReady?.({ find: () => editor.trigger("studio", "actions.find", null) });
          editor.onDidChangeCursorSelection(() => {
            const range = editor.getSelection();
            const model = editor.getModel();
            onSelection?.(range && model ? model.getValueInRange(range) : "");
          });
        }}
        options={{
          fontSize: 12,
          lineNumbers: "on",
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          autoIndent: "full",
          folding: true,
          wordWrap: "on",
          padding: { top: 12 },
        }}
      />
    </div>
  );
}
