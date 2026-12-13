"use client";

import type { PreviewTab, ProjectFile, TaskSummary } from "@/components/action-platform/studio/types/studio-ui";

function parsePreview(files: ProjectFile[], task: TaskSummary | null) {
  const action = files.find((file) => file.path === "action.json");
  let title = "실행 전 Preview";
  const rows: Array<{ label: string; value: string }> = [];
  let sampleNote = "아직 실행 결과가 없습니다. Run / 자율 개발로 검증하세요.";
  if (action) {
    try {
      const manifest = JSON.parse(action.contents) as {
        name?: string;
        metadata?: { dataMode?: string; fixtureReason?: string; testInput?: Record<string, unknown> };
      };
      title = manifest.name ?? title;
      if (manifest.metadata?.testInput) {
        for (const [key, value] of Object.entries(manifest.metadata.testInput)) {
          rows.push({ label: key, value: String(value) });
        }
      }
      sampleNote =
        manifest.metadata?.dataMode === "fixture"
          ? `샘플/fixture — ${manifest.metadata.fixtureReason ?? "live API 미연결"}`
          : "live dataMode";
    } catch {
      sampleNote = "action.json 파싱 실패";
    }
  }
  const output = task?.verificationResults?.output;
  if (output) {
    for (const [key, value] of Object.entries(output)) {
      if (typeof value === "string" || typeof value === "number") {
        rows.push({ label: key, value: String(value) });
      }
    }
    if (task?.verificationResults?.verified) sampleNote = "검증된 실행 출력 (fixture일 수 있음)";
  }
  return { title, rows: rows.slice(0, 8), sampleNote };
}

export function LivePreview({
  previewTab,
  setPreviewTab,
  files,
  task,
  onRerun,
}: {
  previewTab: PreviewTab;
  setPreviewTab: (tab: PreviewTab) => void;
  files: ProjectFile[];
  task: TaskSummary | null;
  onRerun: () => void;
}) {
  const preview = parsePreview(files, task);
  return (
    <>
      <div className="flex border-b border-white/10">
        {(
          [
            ["preview", "Preview"],
            ["docs", "Documentation"],
            ["analytics", "Analytics"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setPreviewTab(id)}
            className={`flex-1 py-2 text-[11px] ${previewTab === id ? "text-violet-300" : "text-zinc-500"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {previewTab === "preview" ? (
          <div className="mx-auto max-w-[240px] rounded-[1.5rem] border border-white/10 bg-[#14141a] p-3 shadow-xl">
            <p className="text-[10px] text-zinc-500">Rimvio</p>
            <p className="mt-1 text-sm font-medium text-white">{preview.title}</p>
            <div className="mt-3 space-y-2">
              {preview.rows.length === 0 ? (
                <p className="text-[11px] text-zinc-500">실행 데이터 없음</p>
              ) : (
                preview.rows.map((row) => (
                  <div key={row.label} className="rounded-lg bg-white/5 px-2 py-1.5">
                    <p className="text-[10px] text-zinc-500">{row.label}</p>
                    <p className="text-xs text-zinc-100">{row.value}</p>
                  </div>
                ))
              )}
            </div>
            <p className="mt-3 text-[10px] leading-4 text-amber-200/80">{preview.sampleNote}</p>
            <button
              type="button"
              onClick={onRerun}
              className="mt-3 w-full rounded-full border border-white/10 py-1.5 text-[11px] text-zinc-300"
            >
              다시 실행
            </button>
          </div>
        ) : null}
        {previewTab === "docs" ? (
          <pre className="whitespace-pre-wrap text-[11px] leading-5 text-zinc-400">
            {files.find((file) => file.path === "README.md" || file.path === "guide.md")?.contents ??
              "README / guide.md가 없습니다."}
          </pre>
        ) : null}
        {previewTab === "analytics" ? (
          <div className="space-y-2 text-xs text-zinc-400">
            <p>실행 기록: {task?.verificationResults ? "1+ (session)" : "0"}</p>
            <p>성공률: {task?.verificationResults?.verified ? "검증 통과 1건" : "—"}</p>
            <p className="text-[10px] text-zinc-600">Hub 누적 통계는 Creator Center Phase에서 연결</p>
          </div>
        ) : null}
      </div>
    </>
  );
}
