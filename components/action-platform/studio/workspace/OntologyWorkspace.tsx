"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createBlankEntity,
  createBlankRelation,
  deleteOntologyEntity,
  deleteOntologyRelation,
  moveOntologyEntity,
  upsertOntologyEntity,
  upsertOntologyRelation,
} from "@/lib/ontology-pool/mutate";
import type {
  OntologyDefinition,
  OntologyEntity,
  OntologyGraphHighlight,
  OntologyRelation,
  OntologyRelationKind,
} from "@/lib/ontology-pool/types";

export function OntologyWorkspace({ projectId }: { projectId: string }) {
  const [defs, setDefs] = useState<OntologyDefinition[]>([]);
  const [activeId, setActiveId] = useState<string>("manufacturing.core");
  const [def, setDef] = useState<OntologyDefinition | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [selectedRelationId, setSelectedRelationId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<OntologyGraphHighlight | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [relLabel, setRelLabel] = useState("연결");
  const [relKind, setRelKind] = useState<OntologyRelationKind>("custom");

  const reload = useCallback(async () => {
    const res = await fetch("/api/platform/ontology-pool/definitions?seed=1");
    const json = (await res.json()) as { ok: boolean; definitions?: OntologyDefinition[] };
    if (json.ok && json.definitions) {
      setDefs(json.definitions);
      const current = json.definitions.find((row) => row.id === activeId) ?? json.definitions[0];
      if (current) {
        setDef(current);
        setActiveId(current.id);
        setDirty(false);
        setSelectedEntityId(current.entities[0]?.id ?? null);
      }
    }
  }, [activeId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectedEntity = useMemo(
    () => def?.entities.find((row) => row.id === selectedEntityId) ?? null,
    [def, selectedEntityId],
  );

  const relationsForEntity = useMemo(() => {
    if (!def || !selectedEntityId) return [];
    return def.relations.filter(
      (rel) => rel.fromEntityId === selectedEntityId || rel.toEntityId === selectedEntityId,
    );
  }, [def, selectedEntityId]);

  async function persist(next: OntologyDefinition) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/platform/ontology-pool/definitions/${next.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: next }),
      });
      const json = (await res.json()) as { ok: boolean; definition?: OntologyDefinition; message?: string };
      if (!json.ok || !json.definition) throw new Error(json.message ?? "save failed");
      setDef(json.definition);
      setDefs((rows) => rows.map((row) => (row.id === json.definition!.id ? json.definition! : row)));
      setDirty(false);
      setMessage("저장됨 · 게시 전 Validate 필요");
      return json.definition;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "save failed");
      return null;
    } finally {
      setBusy(false);
    }
  }

  function applyLocal(next: OntologyDefinition) {
    setDef(next);
    setDirty(true);
    setHighlight(null);
  }

  async function runValidate() {
    if (!def) return;
    setBusy(true);
    try {
      if (dirty) {
        const saved = await persist(def);
        if (!saved) return;
      }
      const res = await fetch(`/api/platform/ontology-pool/definitions/${def.id}/validate`, { method: "POST" });
      const json = (await res.json()) as { ok: boolean; definition?: OntologyDefinition; message?: string };
      if (!json.ok) throw new Error(json.message ?? "validate failed");
      if (json.definition) {
        setDef(json.definition);
        setDefs((rows) => rows.map((row) => (row.id === json.definition!.id ? json.definition! : row)));
      }
      setMessage("검증 완료");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "validate failed");
    } finally {
      setBusy(false);
    }
  }

  async function runPublish() {
    if (!def) return;
    if (!window.confirm("Hub Ontology Registry에 게시합니다. 승인하시겠습니까?")) return;
    setBusy(true);
    try {
      if (dirty) {
        const saved = await persist(def);
        if (!saved) return;
      }
      const res = await fetch(`/api/platform/ontology-pool/definitions/${def.id}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approved: true, actorId: "studio" }),
      });
      const json = (await res.json()) as { ok: boolean; definition?: OntologyDefinition; message?: string };
      if (!json.ok) throw new Error(json.message ?? "publish failed");
      if (json.definition) setDef(json.definition);
      setMessage("Hub에 게시됨");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "publish failed");
    } finally {
      setBusy(false);
    }
  }

  async function simulateAgentPath() {
    const res = await fetch(`/api/platform/ontology-pool/definitions/${activeId}/agent-preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scenario: "production_delay" }),
    });
    const json = (await res.json()) as {
      ok: boolean;
      highlight?: OntologyGraphHighlight;
      summary?: string;
    };
    if (json.ok && json.highlight) {
      setHighlight(json.highlight);
      setMessage(json.summary ?? "Agent 경로 미리보기");
    }
  }

  function addEntity() {
    if (!def) return;
    const entity = createBlankEntity(newLabel || `객체 ${def.entities.length + 1}`, {
      x: 40 + (def.entities.length % 5) * 110,
      y: 40 + Math.floor(def.entities.length / 5) * 70,
    });
    applyLocal(upsertOntologyEntity(def, entity));
    setSelectedEntityId(entity.id);
    setNewLabel("");
  }

  function renameSelected(label: string) {
    if (!def || !selectedEntity) return;
    applyLocal(upsertOntologyEntity(def, { ...selectedEntity, label }));
  }

  function removeSelectedEntity() {
    if (!def || !selectedEntityId) return;
    if (!window.confirm(`엔티티 「${selectedEntityId}」와 관련 relation을 삭제할까요?`)) return;
    applyLocal(deleteOntologyEntity(def, selectedEntityId));
    setSelectedEntityId(null);
  }

  function startLink() {
    setLinkFromId(selectedEntityId);
    setMessage(selectedEntityId ? `연결 시작: ${selectedEntityId} → 대상 노드 클릭` : "먼저 엔티티를 선택하세요");
  }

  function onSelectEntity(id: string) {
    setSelectedRelationId(null);
    if (linkFromId && linkFromId !== id && def) {
      try {
        const rel = createBlankRelation({
          fromEntityId: linkFromId,
          toEntityId: id,
          label: relLabel,
          kind: relKind,
        });
        applyLocal(upsertOntologyRelation(def, rel));
        setSelectedRelationId(rel.id);
        setMessage(`relation 추가: ${linkFromId} → ${id}`);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "relation failed");
      }
      setLinkFromId(null);
      return;
    }
    setSelectedEntityId(id);
  }

  function removeSelectedRelation() {
    if (!def || !selectedRelationId) return;
    applyLocal(deleteOntologyRelation(def, selectedRelationId));
    setSelectedRelationId(null);
  }

  function onMoveEntity(entityId: string, position: { x: number; y: number }) {
    if (!def) return;
    applyLocal(moveOntologyEntity(def, entityId, position));
  }

  if (!def) {
    return <p className="p-6 text-sm text-zinc-500">온톨로지 로딩…</p>;
  }

  const verified = def.validation?.status === "pass" && !dirty;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#08080c]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <div className="text-[11px] text-zinc-500">
          Digital Ontology Studio · project {projectId}
          {dirty ? <span className="ml-2 text-amber-300">unsaved</span> : null}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={busy || !dirty}
            className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5 disabled:opacity-40"
            onClick={() => void persist(def)}
          >
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
            onClick={() => void runValidate()}
          >
            Validate
          </button>
          <button
            type="button"
            disabled={busy || !verified}
            className="rounded-lg bg-violet-600 px-2 py-1 text-[11px] text-white disabled:opacity-40"
            onClick={() => void runPublish()}
          >
            Publish
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[11rem_minmax(0,1fr)_16rem]">
        <aside className="border-b border-white/10 p-2 lg:border-b-0 lg:border-r">
          <p className="px-1 text-[10px] font-semibold uppercase text-zinc-500">Ontology</p>
          <ul className="mt-2 space-y-1">
            {defs.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (dirty && !window.confirm("저장하지 않은 변경을 버릴까요?")) return;
                    setActiveId(row.id);
                    setDef(row);
                    setDirty(false);
                    setHighlight(null);
                    setSelectedEntityId(row.entities[0]?.id ?? null);
                  }}
                  className={`w-full rounded-lg px-2 py-1.5 text-left text-[11px] ${
                    row.id === activeId ? "bg-violet-500/20 text-violet-100" : "text-zinc-400 hover:bg-white/5"
                  }`}
                >
                  {row.name}
                  <span className="block text-[9px] text-zinc-600">v{row.version}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="relative min-h-[280px] overflow-hidden">
          <OntologyGraph
            def={def}
            selectedEntityId={selectedEntityId}
            selectedRelationId={selectedRelationId}
            highlight={highlight}
            onSelectEntity={onSelectEntity}
            onSelectRelation={setSelectedRelationId}
            onMoveEntity={onMoveEntity}
          />
          <div className="absolute bottom-2 left-2 flex flex-wrap gap-1">
            <button
              type="button"
              className="rounded-md bg-black/60 px-2 py-1 text-[10px] text-zinc-300 hover:bg-black/80"
              onClick={() => void simulateAgentPath()}
            >
              Agent: 생산 지연 경로
            </button>
            <button
              type="button"
              className="rounded-md bg-black/60 px-2 py-1 text-[10px] text-zinc-300 hover:bg-black/80"
              onClick={startLink}
            >
              Relation 연결
            </button>
          </div>
        </section>

        <aside className="space-y-3 overflow-auto border-t border-white/10 p-3 lg:border-l lg:border-t-0">
          <div>
            <p className="text-[10px] font-semibold uppercase text-zinc-500">Add entity</p>
            <div className="mt-1 flex gap-1">
              <input
                value={newLabel}
                onChange={(event) => setNewLabel(event.target.value)}
                placeholder="이름"
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-200 outline-none"
              />
              <button
                type="button"
                onClick={addEntity}
                className="rounded-lg bg-white/10 px-2 py-1 text-[11px] text-zinc-100 hover:bg-white/15"
              >
                +
              </button>
            </div>
          </div>

          <div>
            <p className="text-[10px] font-semibold uppercase text-zinc-500">Relation defaults</p>
            <input
              value={relLabel}
              onChange={(event) => setRelLabel(event.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-200 outline-none"
            />
            <select
              value={relKind}
              onChange={(event) => setRelKind(event.target.value as OntologyRelationKind)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-zinc-200 outline-none"
            >
              {(["owns", "produces", "requires", "causes", "occurs_at", "custom"] as const).map((kind) => (
                <option key={kind} value={kind}>
                  {kind}
                </option>
              ))}
            </select>
            {linkFromId ? (
              <p className="mt-1 text-[10px] text-amber-300">from={linkFromId} · 대상 클릭</p>
            ) : null}
          </div>

          <EntityPanel
            entity={selectedEntity}
            relations={relationsForEntity}
            selectedEntityId={selectedEntityId}
            onRename={renameSelected}
            onDeleteEntity={removeSelectedEntity}
            onSelectRelation={(id) => setSelectedRelationId(id)}
            selectedRelationId={selectedRelationId}
            onDeleteRelation={removeSelectedRelation}
          />
        </aside>
      </div>

      <footer className="grid shrink-0 grid-cols-1 gap-2 border-t border-white/10 p-3 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#0e0e12] p-3">
          <p className="text-[10px] font-semibold text-violet-300">Edit tips</p>
          <ul className="mt-1 list-inside list-disc text-[11px] text-zinc-500">
            <li>노드 드래그로 위치 변경 → Save</li>
            <li>Relation 연결: 출발 선택 → 버튼 → 도착 클릭</li>
            <li>Publish는 Validate pass + 승인 후에만</li>
          </ul>
        </div>
        <ValidationPanel validation={def.validation} dirty={dirty} />
      </footer>
      {message ? <p className="px-4 pb-2 text-[11px] text-zinc-500">{message}</p> : null}
    </div>
  );
}

function EntityPanel({
  entity,
  relations,
  selectedEntityId,
  selectedRelationId,
  onRename,
  onDeleteEntity,
  onSelectRelation,
  onDeleteRelation,
}: {
  entity: OntologyEntity | null;
  relations: OntologyRelation[];
  selectedEntityId: string | null;
  selectedRelationId: string | null;
  onRename: (label: string) => void;
  onDeleteEntity: () => void;
  onSelectRelation: (id: string) => void;
  onDeleteRelation: () => void;
}) {
  return (
    <>
      <p className="text-[10px] font-semibold uppercase text-zinc-500">Entity</p>
      {entity ? (
        <>
          <input
            value={entity.label}
            onChange={(event) => onRename(event.target.value)}
            className="mt-2 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-zinc-100 outline-none"
          />
          <p className="mt-1 font-mono text-[10px] text-zinc-600">{entity.id}</p>
          <ul className="mt-3 space-y-1 text-[11px]">
            {entity.properties.map((prop) => (
              <li key={prop.id} className="flex justify-between gap-2 text-zinc-400">
                <span>
                  {prop.name}
                  {prop.role === "pk" ? " · PK" : ""}
                </span>
                <span className="text-zinc-600">{prop.dataType}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onDeleteEntity}
            className="mt-3 rounded-lg border border-red-500/30 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/10"
          >
            Delete entity
          </button>
          <p className="mt-4 text-[10px] font-semibold uppercase text-zinc-500">Relations</p>
          <ul className="mt-1 space-y-1 text-[11px] text-zinc-400">
            {relations.map((rel) => (
              <li key={rel.id}>
                <button
                  type="button"
                  onClick={() => onSelectRelation(rel.id)}
                  className={`w-full rounded-md px-1 py-0.5 text-left ${
                    selectedRelationId === rel.id ? "bg-violet-500/20 text-violet-100" : "hover:bg-white/5"
                  }`}
                >
                  {rel.label} → {rel.fromEntityId === selectedEntityId ? rel.toEntityId : rel.fromEntityId}
                </button>
              </li>
            ))}
          </ul>
          {selectedRelationId ? (
            <button
              type="button"
              onClick={onDeleteRelation}
              className="mt-2 rounded-lg border border-red-500/30 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/10"
            >
              Delete relation
            </button>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-[11px] text-zinc-600">그래프에서 객체를 선택하세요.</p>
      )}
    </>
  );
}

function ValidationPanel({
  validation,
  dirty,
}: {
  validation?: OntologyDefinition["validation"];
  dirty: boolean;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#0e0e12] p-3">
      <p className="text-[10px] font-semibold text-emerald-400/90">Validation Results</p>
      {dirty ? <p className="mt-1 text-[10px] text-amber-300">편집 후 재검증 필요</p> : null}
      {validation ? (
        <ul className="mt-2 max-h-24 space-y-1 overflow-auto text-[10px]">
          {validation.checks.map((check) => (
            <li key={check.rule} className={check.passed ? "text-emerald-400/80" : "text-red-300"}>
              {check.passed ? "✓" : "✗"} {check.rule}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[11px] text-zinc-600">Validate를 실행하세요.</p>
      )}
    </div>
  );
}

function OntologyGraph({
  def,
  selectedEntityId,
  selectedRelationId,
  highlight,
  onSelectEntity,
  onSelectRelation,
  onMoveEntity,
}: {
  def: OntologyDefinition;
  selectedEntityId: string | null;
  selectedRelationId: string | null;
  highlight: OntologyGraphHighlight | null;
  onSelectEntity: (id: string) => void;
  onSelectRelation: (id: string) => void;
  onMoveEntity: (id: string, position: { x: number; y: number }) => void;
}) {
  const entityById = useMemo(() => new Map(def.entities.map((e) => [e.id, e])), [def.entities]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);

  function clientToSvg(clientX: number, clientY: number): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const local = point.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }

  return (
    <svg
      ref={svgRef}
      className="h-full min-h-[320px] w-full touch-none"
      viewBox="0 0 600 400"
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag) return;
        const local = clientToSvg(event.clientX, event.clientY);
        onMoveEntity(drag.id, {
          x: Math.max(0, Math.min(500, local.x - drag.offsetX)),
          y: Math.max(0, Math.min(352, local.y - drag.offsetY)),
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
        <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#71717a" />
        </marker>
      </defs>
      {def.relations.map((rel) => {
        const from = entityById.get(rel.fromEntityId);
        const to = entityById.get(rel.toEntityId);
        if (!from || !to) return null;
        const x1 = from.position.x + 50;
        const y1 = from.position.y + 24;
        const x2 = to.position.x + 50;
        const y2 = to.position.y + 24;
        const hot =
          selectedRelationId === rel.id ||
          highlight?.relationIds.includes(rel.id) ||
          (highlight?.entityIds.includes(rel.fromEntityId) && highlight.entityIds.includes(rel.toEntityId));
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        return (
          <g
            key={rel.id}
            onClick={(event) => {
              event.stopPropagation();
              onSelectRelation(rel.id);
            }}
            className="cursor-pointer"
          >
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={hot ? "#f87171" : "#52525b"}
              strokeWidth={hot ? 2.5 : 1.5}
              markerEnd="url(#arrow)"
            />
            <text x={midX} y={midY - 6} textAnchor="middle" fill="#71717a" fontSize={10}>
              {rel.label}
            </text>
          </g>
        );
      })}
      {def.entities.map((entity) => (
        <EntityNode
          key={entity.id}
          entity={entity}
          selected={entity.id === selectedEntityId}
          highlighted={highlight?.entityIds.includes(entity.id) ?? false}
          onSelect={() => onSelectEntity(entity.id)}
          onDragStart={(clientX, clientY) => {
            const local = clientToSvg(clientX, clientY);
            dragRef.current = {
              id: entity.id,
              offsetX: local.x - entity.position.x,
              offsetY: local.y - entity.position.y,
            };
            onSelectEntity(entity.id);
          }}
        />
      ))}
    </svg>
  );
}

function EntityNode({
  entity,
  selected,
  highlighted,
  onSelect,
  onDragStart,
}: {
  entity: OntologyEntity;
  selected: boolean;
  highlighted: boolean;
  onSelect: () => void;
  onDragStart: (clientX: number, clientY: number) => void;
}) {
  const fill = highlighted ? "#7f1d1d" : entity.color ?? "#3f3f46";
  const stroke = selected ? "#c4b5fd" : highlighted ? "#fca5a5" : "#3f3f46";
  return (
    <g
      transform={`translate(${entity.position.x}, ${entity.position.y})`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        (event.currentTarget as SVGGElement).setPointerCapture(event.pointerId);
        onDragStart(event.clientX, event.clientY);
      }}
      className="cursor-grab active:cursor-grabbing"
    >
      <rect width={100} height={48} rx={10} fill={fill} stroke={stroke} strokeWidth={selected ? 2 : 1} opacity={0.95} />
      <text x={50} y={28} textAnchor="middle" fill="#fff" fontSize={12} fontWeight={500}>
        {entity.label}
      </text>
    </g>
  );
}
