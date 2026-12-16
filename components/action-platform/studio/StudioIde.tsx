"use client";

import { useEffect, useState } from "react";
import { StudioTopBar } from "@/components/action-platform/studio/StudioTopBar";
import { StudioWorkspaceNav } from "@/components/action-platform/studio/StudioWorkspaceNav";
import { FileExplorer } from "@/components/action-platform/studio/explorer/FileExplorer";
import { WorkspaceSurface } from "@/components/action-platform/studio/workspace/WorkspaceSurface";
import { EditorTabs } from "@/components/action-platform/studio/editor/EditorTabs";
import { StudioAssistant } from "@/components/action-platform/studio/assistant/StudioAssistant";
import { StudioIntelligencePanel } from "@/components/action-platform/studio/intelligence/StudioIntelligencePanel";
import { TerminalPanel } from "@/components/action-platform/studio/terminal/TerminalPanel";
import { LivePreview } from "@/components/action-platform/studio/preview/LivePreview";
import { ReleasePanel } from "@/components/action-platform/studio/deploy/ReleasePanel";
import { ResourceInspector } from "@/components/action-platform/studio/inspector/ResourceInspector";
import {
  QualityHubPanel,
  type QualityHubSection,
} from "@/components/action-platform/studio/inspector/QualityHubPanel";
import { StudioSearchModal } from "@/components/action-platform/studio/search/StudioSearchModal";
import { useStudioProject } from "@/components/action-platform/studio/hooks/useStudioProject";
import { useStudioAgent } from "@/components/action-platform/studio/hooks/useStudioAgent";
import { studioFileLanguage } from "@/lib/action-platform/studio-file-language";
import type { ResourcePassport } from "@/lib/resource-pools/types";
import {
  workspaceKindForResource,
  workspaceKindFromTab,
  type ConsoleTab,
  type PreviewTab,
  type RailId,
  type StudioWorkspaceTab,
  type WorkspaceKind,
} from "@/components/action-platform/studio/types/studio-ui";

export function StudioIde({ projectId }: { projectId: string }) {
  const project = useStudioProject(projectId);
  const agent = useStudioAgent(projectId);

  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [rail, setRail] = useState<RailId>("explorer");
  const [workspaceKind, setWorkspaceKind] = useState<WorkspaceKind>("code");
  const [workspaceTab, setWorkspaceTab] = useState<StudioWorkspaceTab>("data");
  const [previewTab, setPreviewTab] = useState<PreviewTab>("preview");
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("terminal");
  const [approved, setApproved] = useState(false);
  const [releaseNotes, setReleaseNotes] = useState("Studio verified release");
  const [localError, setLocalError] = useState<string | null>(null);
  const [poolQuery, setPoolQuery] = useState("");
  const [selectedResource, setSelectedResource] = useState<ResourcePassport | null>(null);
  const [attachedKeys, setAttachedKeys] = useState<Set<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [qualitySection, setQualitySection] = useState<QualityHubSection | null>(null);

  async function reloadAttached() {
    const response = await fetch(`/api/platform/studio/projects/${projectId}/resources`);
    const json = (await response.json()) as {
      ok: boolean;
      manifest?: { resources: Array<{ pool: string; id: string; version: string }> };
    };
    if (!json.ok || !json.manifest) return;
    setAttachedKeys(new Set(json.manifest.resources.map((row) => `${row.pool}:${row.id}`)));
  }

  useEffect(() => {
    void reloadAttached();
  }, [projectId]);

  useEffect(() => {
    void agent.loadModels();
  }, [agent.loadModels]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!project.files.length) return;
    const next = project.files.find((file) => file.path === selected) ?? project.files[0];
    if (!next) return;
    if (!selected || !project.files.some((file) => file.path === selected)) {
      setSelected(next.path);
      setDraft(next.contents);
      setDirty(false);
      setOpenTabs((tabs) => (tabs.includes(next.path) ? tabs : [...tabs, next.path].slice(-8)));
    }
  }, [project.files, selected]);

  function openFile(path: string) {
    const file = project.files.find((item) => item.path === path);
    if (!file) return;
    setSelected(path);
    setDraft(file.contents);
    setDirty(false);
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path].slice(-8)));
    setWorkspaceKind("code");
    setSelectedResource(null);
    setRail("workspace");
  }

  function openResourceWorkspace(resource: ResourcePassport) {
    setSelectedResource(resource);
    const kind = workspaceKindForResource(resource);
    setWorkspaceKind(kind);
    const tabByKind: Partial<Record<WorkspaceKind, StudioWorkspaceTab>> = {
      data: "data",
      schema: "schema",
      ontology: "ontology",
      formula: "formula",
      simulation: "simulation",
      action: "action",
      composer: "composer",
    };
    if (tabByKind[kind]) setWorkspaceTab(tabByKind[kind]!);
    setRail("workspace");
  }

  async function save() {
    if (!selected) return;
    setLocalError(null);
    try {
      await project.saveFile(selected, draft);
      setDirty(false);
      agent.setLog(`${selected} 저장됨`);
      setConsoleTab("output");
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "저장 실패");
    }
  }

  async function handleAgent() {
    setLocalError(null);
    setRail("ai");
    try {
      const task = await agent.runAgent();
      setConsoleTab("terminal");
      const files = await project.reload();
      const prefer =
        task?.createdFiles.find((path) => path.endsWith("index.ts")) ??
        task?.createdFiles.find((path) => path === "action.json") ??
        "action.json";
      const file = files.find((item) => item.path === prefer) ?? files[0];
      if (file) openFile(file.path);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "Agent 실패");
    }
  }

  async function handleRun() {
    setLocalError(null);
    try {
      const runner = selected ? studioFileLanguage(selected).runner : "action";
      if (dirty) await save();
      if (selected && (runner === "python" || runner === "javascript")) {
        await agent.runFile(selected);
        setConsoleTab("terminal");
        return;
      }
      await agent.runTest();
      setConsoleTab("terminal");
      await project.reload();
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "실행 실패");
    }
  }

  async function handlePublish() {
    setLocalError(null);
    try {
      await agent.publish(approved, releaseNotes);
      setConsoleTab("output");
      await project.reload();
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "배포 실패");
    }
  }

  async function attachResource(resource: ResourcePassport) {
    setLocalError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/resources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          op: "attach",
          pool: resource.pool,
          id: resource.id,
          version: resource.version,
        }),
      });
      const json = (await response.json()) as { ok: boolean; message?: string };
      if (!json.ok) throw new Error(json.message ?? "attach failed");
      await reloadAttached();
      await project.reload();
      setSelectedResource(resource);
      agent.setLog(`Attached ${resource.pool}:${resource.id}@${resource.version}`);
      setConsoleTab("output");
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "attach failed");
    }
  }

  async function detachResource(resource: ResourcePassport) {
    setLocalError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/resources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          op: "detach",
          pool: resource.pool,
          id: resource.id,
          version: resource.version,
        }),
      });
      const json = (await response.json()) as { ok: boolean; message?: string };
      if (!json.ok) throw new Error(json.message ?? "detach failed");
      await reloadAttached();
      await project.reload();
      agent.setLog(`Detached ${resource.pool}:${resource.id}@${resource.version}`);
      setConsoleTab("output");
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "detach failed");
    }
  }

  const verified = Boolean(
    agent.task?.guideline?.passed && agent.task?.verificationResults?.verified && project.release?.readyToPublish,
  );
  const error = localError || project.error;

  return (
    <div className="flex h-dvh flex-col bg-[#0b0b0f] text-zinc-100">
      <StudioTopBar
        onExplore={() => {
          setRail("explorer");
          setQualitySection(null);
        }}
        onSearch={() => setSearchOpen(true)}
      />
      <StudioSearchModal
        open={searchOpen}
        projectId={projectId}
        onClose={() => setSearchOpen(false)}
        onOpenFile={openFile}
      />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-12 shrink-0 flex-col items-center gap-2 border-r border-white/10 py-3">
          {(
            [
              ["explorer", "탐색"],
              ["workspace", "작업"],
              ["ai", "AI"],
              ["intelligence", "지능"],
              ["debug", "디버그"],
              ["deploy", "배포"],
              ["analytics", "통계"],
              ["settings", "설정"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              title={label}
              onClick={() => {
                if (id === "settings") {
                  window.location.href = "/platform/studio/settings";
                  return;
                }
                setRail(id);
                if (id === "debug") setConsoleTab("logs");
                if (id === "analytics") setPreviewTab("analytics");
              }}
              className={`flex h-9 w-9 items-center justify-center rounded-xl text-[10px] ${
                rail === id ? "bg-violet-500 text-white" : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
              }`}
            >
              {id === "ai" ? "AI" : label.slice(0, 1)}
            </button>
          ))}
        </aside>

        <div className={`${rail === "explorer" || rail === "workspace" ? "flex" : "hidden lg:flex"}`}>
          <FileExplorer
            projectName={project.name}
            projectId={projectId}
            files={project.files}
            selected={selected}
            releaseReady={Boolean(project.release?.readyToPublish)}
            onOpen={openFile}
            onOpenDataWorkspace={() => {
              setWorkspaceTab("data");
              setWorkspaceKind("data");
              setRail("workspace");
            }}
            onOpenOntologyWorkspace={() => {
              setWorkspaceTab("ontology");
              setWorkspaceKind("ontology");
              setRail("workspace");
            }}
            selectedResourceKey={
              selectedResource ? `${selectedResource.pool}:${selectedResource.id}@${selectedResource.version}` : null
            }
            onSelectResource={(resource) => {
              setSelectedResource(resource);
              openResourceWorkspace(resource);
            }}
            onAttachResource={(resource) => void attachResource(resource)}
            attachedKeys={attachedKeys}
            globalQuery={poolQuery}
            onGlobalQuery={setPoolQuery}
            onOpenQuality={(section) => {
              setQualitySection(section);
              setRail("debug");
            }}
          />
        </div>

        <section className="flex min-w-0 flex-1 flex-col">
          <StudioWorkspaceNav
            active={workspaceTab}
            onChange={(tab) => {
              setWorkspaceTab(tab);
              setWorkspaceKind(workspaceKindFromTab(tab));
              setRail("workspace");
              setQualitySection(null);
            }}
          />
          {workspaceKind === "code" || workspaceKind === "action" ? (
            <EditorTabs
              tabs={openTabs}
              selected={selected}
              dirty={dirty}
              crumbs={selected ? [...selected.split("/"), studioFileLanguage(selected).label] : []}
              pending={agent.pending}
              onSelect={openFile}
              onSave={() => void save()}
              onRun={() => void handleRun()}
            />
          ) : null}
          <WorkspaceSurface
            kind={workspaceKind}
            resource={selectedResource}
            projectId={projectId}
            onGoData={() => {
              setWorkspaceTab("data");
              setWorkspaceKind("data");
            }}
            onGoSchema={() => {
              setWorkspaceTab("schema");
              setWorkspaceKind("schema");
            }}
            filePath={selected}
            draft={draft}
            onDraftChange={(next) => {
              setDraft(next);
              setDirty(true);
            }}
          />
          <TerminalPanel
            consoleTab={consoleTab}
            setConsoleTab={setConsoleTab}
            log={agent.log}
            error={error}
            task={agent.task}
          />
        </section>

        <aside
          className={`${rail === "ai" || rail === "intelligence" ? "flex" : "hidden xl:flex"} w-[min(100%,22rem)] shrink-0 flex-col border-l border-white/10 xl:w-96`}
        >
          {rail === "intelligence" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <StudioIntelligencePanel projectId={projectId} active />
            </div>
          ) : null}
          <div className={`${rail === "intelligence" ? "hidden" : "flex"} min-h-0 flex-1 flex-col`}>
            <StudioAssistant
              mode={agent.mode}
              setMode={agent.setMode}
              modelFamily={agent.modelFamily}
              setModelFamily={agent.setModelFamily}
              manualModel={agent.manualModel}
              setManualModel={agent.setManualModel}
              models={agent.models}
              utterance={agent.utterance}
              setUtterance={agent.setUtterance}
              chat={agent.chat}
              task={agent.task}
              pending={agent.pending}
              projectName={project.name}
              onSubmit={() => void handleAgent()}
              onOpenCode={() => openFile("action.json")}
              onDeployFocus={() => setRail("deploy")}
              onCancel={() => void agent.cancel()}
              onResolveApproval={(approvalId, decision) => void agent.resolveApproval(approvalId, decision)}
              onOpenFile={openFile}
            />
          </div>
          {selectedResource ? (
            <div className="max-h-48 shrink-0 overflow-auto border-t border-white/10">
              <ResourceInspector
                resource={selectedResource}
                attached={attachedKeys.has(`${selectedResource.pool}:${selectedResource.id}`)}
                onAttach={() => void attachResource(selectedResource)}
                onDetach={() => void detachResource(selectedResource)}
              />
            </div>
          ) : null}
          {qualitySection ? (
            <QualityHubPanel
              projectId={projectId}
              section={qualitySection}
              onClose={() => setQualitySection(null)}
              onFocusDeploy={() => {
                setQualitySection("publishGate");
                setRail("deploy");
              }}
            />
          ) : null}
          {rail === "deploy" && !qualitySection ? (
            <>
              <LivePreview
                previewTab={previewTab}
                setPreviewTab={setPreviewTab}
                files={project.files}
                task={agent.task}
                onRerun={() => void handleRun()}
              />
              <ReleasePanel
                release={project.release}
                verified={verified}
                approved={approved}
                setApproved={setApproved}
                releaseNotes={releaseNotes}
                setReleaseNotes={setReleaseNotes}
                pending={agent.pending}
                onPublish={() => void handlePublish()}
              />
            </>
          ) : null}
        </aside>
      </div>
      {error ? <div className="border-t border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-200">{error}</div> : null}
    </div>
  );
}
