"use client";

export function EditorTabs({
  tabs,
  selected,
  dirty,
  crumbs,
  pending,
  onSelect,
  onSave,
  onRun,
}: {
  tabs: string[];
  selected: string;
  dirty: boolean;
  crumbs: string[];
  pending: string | null;
  onSelect: (path: string) => void;
  onSave: () => void;
  onRun: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-1 border-b border-white/10 px-2 py-1">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => onSelect(tab)}
              className={`shrink-0 rounded-t-md px-2.5 py-1 text-[11px] ${
                selected === tab ? "bg-white/10 text-white" : "text-zinc-500"
              }`}
            >
              {tab.split("/").pop()}
              {selected === tab && dirty ? " •" : ""}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onSave}
          disabled={!selected || pending !== null}
          className="rounded-full px-2 py-1 text-[11px] text-zinc-400 hover:text-white disabled:opacity-40"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onRun}
          disabled={pending !== null}
          className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] text-emerald-200 disabled:opacity-40"
        >
          {pending === "test" || pending === "run" ? "Running…" : "▶ Run"}
        </button>
      </div>
      <div className="border-b border-white/5 px-3 py-1 text-[10px] text-zinc-500">
        {crumbs.length ? crumbs.join(" › ") : "파일 없음"}
        {dirty ? " · modified" : ""}
      </div>
    </>
  );
}
