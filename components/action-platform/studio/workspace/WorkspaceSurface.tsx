"use client";

import { useState, type ReactNode } from "react";
import { CodeEditor } from "@/components/action-platform/studio/editor/CodeEditor";
import { DataWorkspaceStudio } from "@/components/action-platform/studio/workspace/DataWorkspace";
import { OntologyWorkspace } from "@/components/action-platform/studio/workspace/OntologyWorkspace";
import { SchemaMapperWorkspace } from "@/components/action-platform/studio/workspace/SchemaMapperWorkspace";
import { ComposerWorkspace } from "@/components/action-platform/studio/workspace/ComposerWorkspace";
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
    return <ComposerWorkspace resource={resource} projectId={projectId} />;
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
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function evaluate() {
    if (!resource) return;
    setPending(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/platform/formula-pool/evaluate", {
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
      const json = (await response.json()) as Record<string, unknown>;
      if (!response.ok || json.ok === false) {
        throw new Error(String(json.message ?? json.error ?? "evaluate failed"));
      }
      setResult(JSON.stringify(json, null, 2));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "evaluate failed");
    } finally {
      setPending(false);
    }
  }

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
            disabled={pending}
            className="mt-3 rounded-lg border border-white/10 px-3 py-1.5 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-40"
            onClick={() => void evaluate()}
          >
            {pending ? "실행 중…" : "데모 엔티티로 미리보기 (Samsung Q3)"}
          </button>
          {error ? <p className="mt-2 text-[11px] text-red-300">{error}</p> : null}
          {result ? (
            <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-black/40 p-2 text-[10px] text-zinc-300">
              {result}
            </pre>
          ) : null}
        </div>
      ) : (
        <p className="mt-4 text-[11px] text-zinc-600">라이브러리 → 분석식(FORMULA) 항목을 선택하세요.</p>
      )}
    </PanelShell>
  );
}

function SimulationWorkspace({ resource }: { resource: ResourcePassport | null }) {
  return (
    <PanelShell title="시뮬레이션" subtitle="엔진 미구현 — 가짜 결과를 만들지 않습니다">
      <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-100/90">
        <p className="font-medium">MISSING</p>
        <p className="mt-1 text-amber-100/70">
          입력 조건·실행 계획 UI만 표시합니다. 백테스트 숫자나 성공 화면을 생성하지 않습니다.
        </p>
      </div>
      <ul className="mt-4 space-y-1 text-[11px] text-zinc-500">
        <li>Resource: {resource ? `${resource.pool}:${resource.id}@${resource.version}` : "none selected"}</li>
        <li>Engine: not shipped</li>
        <li>Use Composer + Main Agent Runtime for real execution plans</li>
      </ul>
    </PanelShell>
  );
}
