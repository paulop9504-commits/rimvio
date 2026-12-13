"use client";

import type { TreeNode } from "@/components/action-platform/studio/types/studio-ui";

export function FileTree({
  nodes,
  selected,
  depth = 0,
  onOpen,
}: {
  nodes: TreeNode[];
  selected: string;
  depth?: number;
  onOpen: (path: string) => void;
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
              <FileTree nodes={node.children} selected={selected} depth={depth + 1} onOpen={onOpen} />
            </details>
          </li>
        ) : (
          <li key={node.path}>
            <button
              type="button"
              onClick={() => node.path && onOpen(node.path)}
              className={`w-full truncate rounded-md px-2 py-1 text-left text-[12px] ${
                selected === node.path ? "bg-violet-500/20 text-violet-100" : "text-zinc-400 hover:bg-white/5"
              }`}
              style={{ paddingLeft: 8 + depth * 10 }}
            >
              {node.name}
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
