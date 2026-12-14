"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { FileTree } from "@/components/action-platform/studio/explorer/FileTree";
import { ResourcePoolsPanel } from "@/components/action-platform/studio/explorer/ResourcePoolsPanel";
import { buildFileTree, type ProjectFile } from "@/components/action-platform/studio/types/studio-ui";
import type { ResourcePassport } from "@/lib/resource-pools/types";

export function FileExplorer({
  projectName,
  projectId,
  files,
  selected,
  releaseReady,
  onOpen,
  onOpenDataWorkspace,
  onOpenOntologyWorkspace,
  selectedResourceKey,
  onSelectResource,
  onAttachResource,
  attachedKeys,
  globalQuery,
  onGlobalQuery,
  onOpenQuality,
}: {
  projectName: string;
  projectId: string;
  files: ProjectFile[];
  selected: string;
  releaseReady: boolean;
  onOpen: (path: string) => void;
  onOpenDataWorkspace?: () => void;
  onOpenOntologyWorkspace?: () => void;
  selectedResourceKey: string | null;
  onSelectResource: (resource: ResourcePassport) => void;
  onAttachResource: (resource: ResourcePassport) => void;
  attachedKeys: Set<string>;
  globalQuery: string;
  onGlobalQuery: (value: string) => void;
  onOpenQuality?: (
    section: "validation" | "evidence" | "publishGate" | "versions" | "dependencies" | "deployments",
  ) => void;
}) {
  const [hubOpen, setHubOpen] = useState(true);
  const tree = useMemo(() => {
    const paths = files.map((file) => file.path);
    if (!globalQuery.trim()) return buildFileTree(paths);
    const q = globalQuery.trim().toLowerCase();
    return buildFileTree(paths.filter((path) => path.toLowerCase().includes(q)));
  }, [files, globalQuery]);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/10">
      <div className="border-b border-white/10 px-3 py-2">
        <p className="truncate text-xs font-medium text-zinc-200">{projectName || projectId}</p>
        <p className="text-[10px] text-zinc-500">{releaseReady ? "release ready" : "0.1.0 draft"}</p>
        <input
          value={globalQuery}
          onChange={(event) => onGlobalQuery(event.target.value)}
          placeholder="프로젝트·라이브러리 검색…"
          className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-[11px] text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-violet-500/40"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex items-center justify-between px-3 pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Project</p>
          <div className="flex gap-1">
            {onOpenDataWorkspace ? (
              <button
                type="button"
                onClick={onOpenDataWorkspace}
                className="rounded-md bg-white/5 px-1.5 py-0.5 text-[9px] text-violet-200 hover:bg-violet-500/20"
              >
                Data
              </button>
            ) : null}
            {onOpenOntologyWorkspace ? (
              <button
                type="button"
                onClick={onOpenOntologyWorkspace}
                className="rounded-md bg-white/5 px-1.5 py-0.5 text-[9px] text-teal-200 hover:bg-teal-500/20"
              >
                Ontology
              </button>
            ) : null}
          </div>
        </div>
        <div className="px-1 py-2">
          {files.length === 0 ? (
            <p className="px-2 text-xs text-zinc-500">파일이 없습니다. AI에게 Action 개발을 요청하세요.</p>
          ) : (
            <FileTree nodes={tree} selected={selected} onOpen={onOpen} />
          )}
        </div>

        <ResourcePoolsPanel
          projectId={projectId}
          query={globalQuery}
          attachedKeys={attachedKeys}
          selectedKey={selectedResourceKey}
          onSelect={onSelectResource}
          onAttach={onAttachResource}
        />

        <div className="border-t border-white/10">
          <div className="px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">품질</p>
          </div>
          <ul className="space-y-1 px-3 pb-2 text-[11px] text-zinc-400">
            <li>
              <Link href="/platform/data" className="hover:text-zinc-200">
                검증 · 데이터
              </Link>
            </li>
            <li>
              <button
                type="button"
                className="hover:text-zinc-200"
                onClick={() => onOpenQuality?.("validation")}
              >
                Validation
              </button>
            </li>
            <li>
              <button type="button" className="hover:text-zinc-200" onClick={() => onOpenQuality?.("evidence")}>
                Evidence
              </button>
            </li>
            <li>
              <button
                type="button"
                className="hover:text-zinc-200"
                onClick={() => onOpenQuality?.("publishGate")}
              >
                Publish Gate
              </button>
            </li>
          </ul>
        </div>

        <div className="border-t border-white/10">
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wide text-zinc-500 hover:bg-white/5"
            onClick={() => setHubOpen((value) => !value)}
          >
            <span>Hub</span>
            <span>{hubOpen ? "▾" : "▸"}</span>
          </button>
          {hubOpen ? (
            <ul className="space-y-1 px-3 pb-3 text-[11px] text-zinc-400">
              <li>
                <Link href="/platform/hub" className="hover:text-zinc-200">
                  Published
                </Link>
              </li>
              <li>
                <button type="button" className="hover:text-zinc-200" onClick={() => onOpenQuality?.("versions")}>
                  Versions
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="hover:text-zinc-200"
                  onClick={() => onOpenQuality?.("dependencies")}
                >
                  Dependencies
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="hover:text-zinc-200"
                  onClick={() => onOpenQuality?.("deployments")}
                >
                  Deployments
                </button>
              </li>
            </ul>
          ) : null}
        </div>
      </div>

      <div className="m-2 rounded-xl border border-violet-500/30 bg-violet-500/10 p-3">
        <p className="text-xs font-medium text-violet-100">Build · Verify · Reuse</p>
        <p className="mt-1 text-[11px] leading-4 text-violet-200/80">
          데이터·분석식·기능을 만들고 검증한 뒤 라이브러리에 등록해 다른 프로젝트에서 재사용합니다.
        </p>
        <Link href="/platform/hub" className="mt-2 inline-flex rounded-full bg-violet-500 px-3 py-1 text-[11px] text-white">
          Open Hub
        </Link>
      </div>
    </aside>
  );
}
