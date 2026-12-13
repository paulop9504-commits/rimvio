"use client";

import type { ReactNode } from "react";
import { CodeEditor } from "@/components/action-platform/studio/editor/CodeEditor";
import { DataWorkspaceStudio } from "@/components/action-platform/studio/workspace/DataWorkspace";
import { OntologyWorkspace } from "@/components/action-platform/studio/workspace/OntologyWorkspace";
import { SchemaMapperWorkspace } from "@/components/action-platform/studio/workspace/SchemaMapperWorkspace";
import type { WorkspaceKind } from "@/components/action-platform/studio/types/studio-ui";
import type { ResourcePassport } from "@/lib/resource-pools/types";

export function WorkspaceSurface({
  kind,
  resource,
  filePath,
  draft,
  onDraftChange,
  projectId,
  onGoData,
  onGoSchema,
}: {
  kind: WorkspaceKind;
  resource: ResourcePassport | null;
  filePath: string;
  draft: string;
  onDraftChange: (value: string) => void;
  projectId: string;
  onGoData?: () => void;
  onGoSchema?: (packageId: string) => void;
}) {
  if (kind === "data") {
    return <DataWorkspaceStudio projectId={projectId} onOpenSchemaMapper={onGoSchema} />;
  }
  if (kind === "ontology") {
    return <OntologyWorkspace projectId={projectId} />;
  }
  if (kind === "schema") {
    return <SchemaMapperWorkspace projectId={projectId} onGoData={onGoData} />;
  }
  if (kind === "formula") {
    return <FormulaWorkspace resource={resource} />;
  }
  if (kind === "simulation") {
    return <SimulationWorkspace resource={resource} />;
  }
  if (kind === "composer") {
    return <ComposerWorkspace resource={resource} />;
  }
  if (kind === "action") {
    return (
      <CodeEditor path={filePath} value={draft} onChange={onDraftChange} />
    );
  }
  return (
    <CodeEditor path={filePath} value={draft} onChange={onDraftChange} />
  );
}

function PanelShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#0e0e12]">
      <div className="border-b border-white/10 px-4 py-3">
        <p className="text-sm font-medium text-zinc-100">{title}</p>
        <p className="mt-0.5 text-[11px] text-zinc-500">{subtitle}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
    </div>
  );
}

function FormulaWorkspace({ resource }: { resource: ResourcePassport | null }) {
  return (
    <PanelShell title="분석식 작업장" subtitle="입력 데이터 선택 · 수식 · 미리보기 · 테스트 (Formula Pool)">
      <ul className="list-inside list-disc space-y-1 text-xs text-zinc-400">
        <li>슬롯은 검증된 Data Pool fact만 바인딩</li>
        <li>PER 등 시점 지표는 asOf 필수</li>
        <li>승인 후 라이브러리에 등록 — 프로젝트 폴더에 SSOT 복사 금지</li>
      </ul>
      {resource ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-black/30 p-3">
          <p className="text-sm text-zinc-200">{resource.name}</p>
          <p className="mt-1 font-mono text-[11px] text-violet-200/90">
            {resource.id}@{resource.version}
          </p>
          <p className="mt-2 text-[11px] text-zinc-500">{resource.purpose || resource.description}</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-[11px] text-zinc-300 hover:bg-white/5"
            onClick={() => {
              void fetch("/api/platform/formula-pool/evaluate", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  formulaId: resource.id,
                  version: resource.version,
                  entityId: "KRX:005930",
                  period: "2026-Q3",
                  asOf: "2026-10-11T00:00:00.000Z",
                  persist: false,
                }),
              });
            }}
          >
            데모 엔티티로 미리보기 (Samsung Q3)
          </button>
        </div>
      ) : (
        <p className="mt-4 text-[11px] text-zinc-600">라이브러리 → 분석식(FORMULA) 항목을 선택하세요.</p>
      )}
    </PanelShell>
  );
}

function SimulationWorkspace({ resource }: { resource: ResourcePassport | null }) {
  return (
    <PanelShell title="시뮬레이션" subtitle="Phase 2 — Formula + Data 연결 · 파라미터 · 백테스트">
      <p className="text-xs text-zinc-500">
        {resource ? `${resource.name} — 준비 중` : "시뮬레이션 풀 항목 선택 (곧)"}
      </p>
    </PanelShell>
  );
}

function ComposerWorkspace({ resource }: { resource: ResourcePassport | null }) {
  return (
    <PanelShell
      title="자원 연결 작업대"
      subtitle="Data → Formula → Simulation → Action — 스키마·단위·버전 검사 후 연결"
    >
      <p className="text-xs text-zinc-400">
        코드 없이 자원을 선택해 파이프라인을 만듭니다. Agent가 호환성을 제안하고, 연결은{" "}
        <code className="text-violet-200/80">rimvio.resources.json</code> ref로만 저장합니다.
      </p>
      {resource ? (
        <p className="mt-3 text-[11px] text-zinc-500">시드 노드: {resource.pool}:{resource.id}</p>
      ) : null}
      <p className="mt-4 text-[11px] text-zinc-600">UI 그래프 편집기 — Phase 2 (compose API는 Product Agent에 일부 구현됨)</p>
    </PanelShell>
  );
}

function motionTablePlaceholder({
  columns = ["컬럼 A", "컬럼 B", "값", "기간"],
}: {
  columns?: string[];
} = {}) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <table className="w-full text-left text-[11px]">
        <thead className="bg-white/5 text-zinc-400">
          <tr>
            {columns.map((col) => (
              <th key={col} className="px-3 py-2 font-medium">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[1, 2, 3].map((row) => (
            <tr key={row} className="border-t border-white/5 text-zinc-600">
              {columns.map((col) => (
                <td key={col} className="px-3 py-2">
                  —
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}