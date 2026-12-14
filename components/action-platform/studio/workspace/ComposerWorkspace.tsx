"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addCompositionStep,
  connectCompositionSteps,
  disconnectCompositionSteps,
  emptyCompositionPlan,
  ensurePlanLayout,
  moveCompositionStep,
  removeCompositionStep,
} from "@/lib/resource-composition/graph-editor";
import type { CompositionPlan, CompositionStep } from "@/lib/resource-composition/types";
import type { ResourcePassport } from "@/lib/resource-pools/types";

type CatalogHit = {
  pool: string;
  id: string;
  version: string;
  name: string;
};

export function ComposerWorkspace({
  resource,
  projectId,
}: {
  resource: ResourcePassport | null;
  projectId?: string;
}) {
  const [utterance, setUtterance] = useState(
    resource ? `${resource.name} 연결해서 실행 계획 세워줘` : "삼성전자 주가 분석해서 엑셀로 만들어줘",
  );
  const [plan, setPlan] = useState<CompositionPlan>(() => emptyCompositionPlan(utterance));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogHit[]>([]);
  const [validation, setValidation] = useState<{ ok: boolean; errors: string[]; topologicalOrder?: string[] } | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/platform/resource-pools?seed=1");
      const json = (await res.json()) as { ok: boolean; resources?: CatalogHit[] };
      if (json.ok) setCatalog((json.resources ?? []).slice(0, 40));
    })();
  }, []);

  const selected = useMemo(
    () => plan.steps.find((step) => step.stepId === selectedId) ?? null,
    [plan.steps, selectedId],
  );

  async function discoverPlan() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/platform/resource-composition", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ utterance, execute: false }),
      });
      const json = (await response.json()) as {
        ok: boolean;
        plan?: CompositionPlan;
        validation?: { ok: boolean; errors: string[]; topologicalOrder?: string[] };
        message?: string;
      };
      if (!json.plan) throw new Error(json.message ?? "composition failed");
      const laid = ensurePlanLayout(json.plan);
      setPlan(laid);
      setValidation(json.validation ?? null);
      setSelectedId(laid.steps[0]?.stepId ?? null);
      setMessage("Discovery plan loaded — edit graph freely");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "composition failed");
    } finally {
      setPending(false);
    }
  }

  async function validateOrRun(execute: boolean) {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/platform/resource-composition", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plan: { ...plan, utterance },
          execute,
          dryRun: true,
          validateOnly: !execute,
        }),
      });
      const json = (await response.json()) as {
        ok: boolean;
        plan?: CompositionPlan;
        validation?: { ok: boolean; errors: string[]; topologicalOrder?: string[] };
        message?: string;
        evidenceId?: string;
      };
      if (json.plan) setPlan(ensurePlanLayout(json.plan));
      setValidation(json.validation ?? null);
      if (!json.ok && json.validation && !json.validation.ok) {
        setError(json.validation.errors.join("; "));
      } else {
        setMessage(
          execute
            ? json.message ?? (json.evidenceId ? `evidence=${json.evidenceId}` : "dry-run done")
            : json.validation?.ok
              ? "DAG validation ok"
              : "validation reported errors",
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "request failed");
    } finally {
      setPending(false);
    }
  }

  function addFromCatalog(hit: CatalogHit) {
    setPlan((prev) =>
      addCompositionStep(prev, {
        resourceId: `${hit.pool}:${hit.id}`,
        resourceType: hit.pool === "formula" || hit.pool === "ontology" ? hit.pool : hit.pool,
        title: hit.name,
        consumeMode: hit.pool === "action" || hit.pool === "skill" ? "invoke" : "query",
      }),
    );
  }

  function onSelectNode(stepId: string) {
    if (linkFromId && linkFromId !== stepId) {
      try {
        setPlan((prev) => connectCompositionSteps(prev, linkFromId, stepId));
        setMessage(`edge ${linkFromId} → ${stepId}`);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "connect failed");
      }
      setLinkFromId(null);
      setSelectedId(stepId);
      return;
    }
    setSelectedId(stepId);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#08080c]">
      <div className="border-b border-white/10 px-4 py-3">
        <p className="text-sm font-medium text-zinc-100">자원 연결 작업대</p>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          자유형 DAG · Discovery 시드 · Validate / Dry-run (가짜 숫자 없음)
          {projectId ? ` · project ${projectId}` : ""}
        </p>
        {resource ? (
          <p className="mt-1 text-[11px] text-zinc-600">
            시드: {resource.pool}:{resource.id}@{resource.version}
          </p>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[14rem_minmax(0,1fr)_15rem]">
        <aside className="space-y-2 overflow-auto border-b border-white/10 p-3 lg:border-b-0 lg:border-r">
          <p className="text-[10px] font-semibold uppercase text-zinc-500">Catalog</p>
          <ul className="space-y-1">
            {catalog.map((hit) => (
              <li key={`${hit.pool}:${hit.id}@${hit.version}`}>
                <button
                  type="button"
                  onClick={() => addFromCatalog(hit)}
                  className="w-full rounded-lg border border-white/10 bg-black/20 px-2 py-1.5 text-left text-[11px] text-zinc-300 hover:border-violet-400/40"
                >
                  <span className="block truncate text-zinc-100">{hit.name}</span>
                  <span className="font-mono text-[9px] text-zinc-600">
                    {hit.pool}:{hit.id}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="relative min-h-[320px]">
          <CompositionGraph
            plan={plan}
            selectedId={selectedId}
            onSelect={onSelectNode}
            onMove={(stepId, position) => setPlan((prev) => moveCompositionStep(prev, stepId, position))}
          />
          <div className="absolute bottom-2 left-2 right-2 space-y-2">
            <textarea
              value={utterance}
              onChange={(event) => setUtterance(event.target.value)}
              rows={2}
              className="w-full resize-none rounded-xl border border-white/10 bg-black/70 px-3 py-2 text-[11px] text-zinc-200 outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={pending}
                onClick={() => void discoverPlan()}
                className="rounded-lg bg-violet-500/90 px-2.5 py-1 text-[11px] text-white disabled:opacity-40"
              >
                Discover plan
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => setLinkFromId(selectedId)}
                className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300"
              >
                Connect edge
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => void validateOrRun(false)}
                className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300"
              >
                Validate
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => void validateOrRun(true)}
                className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300"
              >
                Dry-run
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlan(emptyCompositionPlan(utterance));
                  setSelectedId(null);
                  setValidation(null);
                }}
                className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-zinc-500"
              >
                Clear
              </button>
            </div>
            {linkFromId ? <p className="text-[10px] text-amber-300">from={linkFromId} · click target</p> : null}
            {error ? <p className="text-[11px] text-red-300">{error}</p> : null}
            {message ? <p className="text-[11px] text-emerald-300/90">{message}</p> : null}
          </div>
        </section>

        <aside className="space-y-3 overflow-auto border-t border-white/10 p-3 lg:border-l lg:border-t-0">
          <p className="text-[10px] font-semibold uppercase text-zinc-500">Node</p>
          {selected ? (
            <StepInspector
              step={selected}
              onDelete={() => {
                setPlan((prev) => removeCompositionStep(prev, selected.stepId));
                setSelectedId(null);
              }}
              onDisconnect={(fromId) =>
                setPlan((prev) => disconnectCompositionSteps(prev, fromId, selected.stepId))
              }
            />
          ) : (
            <p className="text-[11px] text-zinc-600">노드를 선택하세요.</p>
          )}
          <div>
            <p className="text-[10px] font-semibold uppercase text-zinc-500">Validation</p>
            {validation ? (
              <p className={`mt-1 text-[11px] ${validation.ok ? "text-emerald-300" : "text-red-300"}`}>
                {validation.ok ? "ok" : validation.errors.join("; ")}
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-zinc-600">Validate를 실행하세요.</p>
            )}
            {validation?.topologicalOrder?.length ? (
              <p className="mt-1 font-mono text-[9px] text-zinc-600">
                order: {validation.topologicalOrder.join(" → ")}
              </p>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}

function StepInspector({
  step,
  onDelete,
  onDisconnect,
}: {
  step: CompositionStep;
  onDelete: () => void;
  onDisconnect: (fromStepId: string) => void;
}) {
  return (
    <div className="space-y-2 text-[11px] text-zinc-400">
      <p className="text-sm text-zinc-100">{step.title}</p>
      <p className="font-mono text-[10px] text-zinc-500">
        {step.stepId}
        <br />
        {step.resourceType}:{step.resourceId}
      </p>
      <p>
        mode={step.consumeMode} · group={step.parallelGroup}
      </p>
      <p>deps: {step.dependsOn.join(", ") || "—"}</p>
      <ul className="space-y-1">
        {step.inputMapping.map((map, index) => (
          <li key={`${map.fromStepId}-${map.toKey}-${index}`} className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px]">
              {map.fromStepId}.{map.fromKey} → {map.toKey}
            </span>
            {map.fromStepId ? (
              <button type="button" className="text-zinc-500 hover:text-red-300" onClick={() => onDisconnect(map.fromStepId!)}>
                ×
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onDelete}
        className="rounded-lg border border-red-500/30 px-2 py-1 text-red-300 hover:bg-red-500/10"
      >
        Delete node
      </button>
    </div>
  );
}

function CompositionGraph({
  plan,
  selectedId,
  onSelect,
  onMove,
}: {
  plan: CompositionPlan;
  selectedId: string | null;
  onSelect: (stepId: string) => void;
  onMove: (stepId: string, position: { x: number; y: number }) => void;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ id: string; ox: number; oy: number } | null>(null);
  const byId = useMemo(() => new Map(plan.steps.map((s) => [s.stepId, s])), [plan.steps]);

  const clientToSvg = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const local = point.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }, []);

  return (
    <svg
      ref={svgRef}
      className="h-full min-h-[360px] w-full touch-none bg-[#0a0a0e]"
      viewBox="0 0 720 420"
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag) return;
        const local = clientToSvg(event.clientX, event.clientY);
        onMove(drag.id, {
          x: Math.max(0, Math.min(580, local.x - drag.ox)),
          y: Math.max(0, Math.min(360, local.y - drag.oy)),
        });
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerLeave={() => {
        dragRef.current = null;
      }}
    >
      <defs>
        <marker id="comp-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#71717a" />
        </marker>
      </defs>
      {plan.steps.flatMap((step) =>
        step.dependsOn.map((dep) => {
          const from = byId.get(dep);
          if (!from?.position || !step.position) return null;
          const x1 = from.position.x + 70;
          const y1 = from.position.y + 26;
          const x2 = step.position.x + 70;
          const y2 = step.position.y + 26;
          return (
            <line
              key={`${dep}->${step.stepId}`}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#52525b"
              strokeWidth={1.5}
              markerEnd="url(#comp-arrow)"
            />
          );
        }),
      )}
      {plan.steps.map((step) => {
        const pos = step.position ?? { x: 40, y: 40 };
        const selected = step.stepId === selectedId;
        return (
          <g
            key={step.stepId}
            transform={`translate(${pos.x}, ${pos.y})`}
            className="cursor-grab active:cursor-grabbing"
            onClick={(event) => {
              event.stopPropagation();
              onSelect(step.stepId);
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
              (event.currentTarget as SVGGElement).setPointerCapture(event.pointerId);
              const local = clientToSvg(event.clientX, event.clientY);
              dragRef.current = { id: step.stepId, ox: local.x - pos.x, oy: local.y - pos.y };
              onSelect(step.stepId);
            }}
          >
            <rect
              width={140}
              height={52}
              rx={10}
              fill={selected ? "#4c1d95" : "#27272a"}
              stroke={selected ? "#c4b5fd" : "#3f3f46"}
              strokeWidth={selected ? 2 : 1}
            />
            <text x={70} y={22} textAnchor="middle" fill="#fafafa" fontSize={11}>
              {step.title.slice(0, 16)}
            </text>
            <text x={70} y={38} textAnchor="middle" fill="#a1a1aa" fontSize={9}>
              {step.resourceType} · g{step.parallelGroup}
            </text>
          </g>
        );
      })}
      {plan.steps.length === 0 ? (
        <text x={360} y={200} textAnchor="middle" fill="#52525b" fontSize={12}>
          Discover plan 또는 Catalog에서 노드 추가
        </text>
      ) : null}
    </svg>
  );
}
