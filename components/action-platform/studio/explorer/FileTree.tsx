"use client";

import type { TreeNode } from "@/components/action-platform/studio/types/studio-ui";

export function FileTree({
  nodes,
  selected,
  depth = 0,
  onOpen,
  marks,
}: {
  nodes: TreeNode[];
  selected: string;
  depth?: number;
  onOpen: (path: string) => void;
  marks?: Record<string, string>;
}) {
  return (
    <ul className={depth === 0 ? "space-y-0.5" : "mt-0.5 space-y-0.5"}>
      {nodes.map((node) =>
        node.children ? (
          <li key={`dir-${node.name}-${depth}`}>
            <details open={depth < 2}>
              <summary
                className="cursor-pointer list-none rounded-md px-2 py-1 text-[12px] text-zinc-400 hover:bg-white/5"
                style={{ paddingLeft: 8 + depth * 10 }}
              >
                <span className="mr-1 text-zinc-600">▸</span>
                {node.name}
              </summary>
              <FileTree nodes={node.children} selected={selected} depth={depth + 1} onOpen={onOpen} marks={marks} />
            </details>
          </li>
        ) : (
          <li key={node.path}>
            <button
              type="button"
              onClick={() => node.path && onOpen(node.path)}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] ${
                selected === node.path ? "bg-violet-500/20 text-violet-100" : "text-zinc-400 hover:bg-white/5"
              }`}
              style={{ paddingLeft: 8 + depth * 10 }}
            >
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              {node.path && marks?.[node.path] ? (
                <span className="shrink-0 text-[10px] text-amber-200">{marks[node.path]}</span>
              ) : null}
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
