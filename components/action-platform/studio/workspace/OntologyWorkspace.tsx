"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { OntologyDefinition, OntologyEntity, OntologyGraphHighlight } from "@/lib/ontology-pool/types";

export function OntologyWorkspace({ projectId }: { projectId: string }) {
  const [defs, setDefs] = useState<OntologyDefinition[]>([]);
  const [activeId, setActiveId] = useState<string>("manufacturing.core");
  const [def, setDef] = useState<OntologyDefinition | null>(null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>("factory");
  const [highlight, setHighlight] = useState<OntologyGraphHighlight | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch("/api/platform/ontology-pool/definitions?seed=1");
    const json = (await res.json()) as { ok: boolean; definitions?: OntologyDefinition[] };
    if (json.ok && json.definitions) {
      setDefs(json.definitions);
      const current = json.definitions.find((row) => row.id === activeId) ?? json.definitions[0];
      if (current) {
        setDef(current);
        setActiveId(current.id);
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

  async function runValidate() {
    if (!def) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/ontology-pool/definitions/${def.id}/validate`, { method: "POST" });
      const json = (await res.json()) as { ok: boolean; definition?: OntologyDefinition; message?: string };
      if (!json.ok) throw new Error(json.message ?? "validate failed");
      if (json.definition) setDef(json.definition);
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

  if (!def) {
    return <p className="p-6 text-sm text-zinc-500">온톨로지 로딩…</p>;
  }

  const verified = def.validation?.status === "pass";

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#08080c]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
        <div className="text-[11px] text-zinc-500">Digital Ontology Studio · project {projectId}</div>
        <ToolbarActions busy={busy} verified={verified} onValidate={() => void runValidate()} onPublish={() => void runPublish()} />
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[11rem_minmax(0,1fr)_15rem]">
        <aside className="border-b border-white/10 p-2 lg:border-b-0 lg:border-r">
          <p className="px-1 text-[10px] font-semibold uppercase text-zinc-500">Ontology</p>
          <ul className="mt-2 space-y-1">
            {defs.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(row.id);
                    setDef(row);
                    setHighlight(null);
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
            highlight={highlight}
            onSelectEntity={setSelectedEntityId}
          />
          <div className="absolute bottom-2 left-2 flex gap-1">
            <button
              type="button"
              className="rounded-md bg-black/60 px-2 py-1 text-[10px] text-zinc-300 hover:bg-black/80"
              onClick={() => void simulateAgentPath()}
            >
              Agent: 생산 지연 경로
            </button>
          </div>
        </section>

        <aside className="border-t border-white/10 p-3 lg:border-l lg:border-t-0">
          <EntityPanel entity={selectedEntity} relations={relationsForEntity} selectedEntityId={selectedEntityId} />
        </aside>
      </div>

      <footer className="grid shrink-0 grid-cols-1 gap-2 border-t border-white/10 p-3 lg:grid-cols-2">
        <AssistantPanel />
        <ValidationPanel validation={def.validation} />
      </footer>
      {message ? <p className="px-4 pb-2 text-[11px] text-zinc-500">{message}</p> : null}
    </div>
  );
}

function ToolbarActions({
  busy,
  verified,
  onValidate,
  onPublish,
}: {
  busy: boolean;
  verified: boolean;
  onValidate: () => void;
  onPublish: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <button
        type="button"
        disabled={busy}
        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/5"
        onClick={onValidate}
      >
        Validate
      </button>
      <button
        type="button"
        disabled={busy || !verified}
        className="rounded-lg bg-violet-600 px-2 py-1 text-[11px] text-white disabled:opacity-40"
        onClick={onPublish}
      >
        Publish
      </button>
    </div>
  );
}

function EntityPanel({
  entity,
  relations,
  selectedEntityId,
}: {
  entity: OntologyEntity | null;
  relations: OntologyDefinition["relations"];
  selectedEntityId: string | null;
}) {
  return (
    <>
      <p className="text-[10px] font-semibold uppercase text-zinc-500">Entity Properties</p>
      {entity ? (
        <>
          <p className="mt-2 text-sm font-medium text-zinc-100">{entity.label}</p>
          <p className="font-mono text-[10px] text-zinc-600">{entity.id}</p>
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
          <p className="mt-4 text-[10px] font-semibold uppercase text-zinc-500">Relations</p>
          <ul className="mt-1 space-y-1 text-[11px] text-zinc-400">
            {relations.map((rel) => (
              <li key={rel.id}>
                {rel.label} → {rel.fromEntityId === selectedEntityId ? rel.toEntityId : rel.fromEntityId}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-2 text-[11px] text-zinc-600">그래프에서 객체를 선택하세요.</p>
      )}
    </>
  );
}

function AssistantPanel() {
  return (
    <div className="rounded-xl border border-white/10 bg-[#0e0e12] p-3">
      <p className="text-[10px] font-semibold text-violet-300">Ontology Assistant</p>
      <p className="mt-1 text-[11px] text-zinc-500">온톨로지에 대해 무엇을 도와드릴까요?</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {["이 데이터에 맞는 객체를 추천해줘", "공장·설비 관계 설명", "Data Pool 매핑 제안", "검증 규칙 만들기"].map(
          (chip) => (
            <button
              key={chip}
              type="button"
              className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-zinc-400 hover:bg-white/5"
            >
              {chip}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

function ValidationPanel({ validation }: { validation?: OntologyDefinition["validation"] }) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#0e0e12] p-3">
      <p className="text-[10px] font-semibold text-emerald-400/90">Validation Results</p>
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
  highlight,
  onSelectEntity,
}: {
  def: OntologyDefinition;
  selectedEntityId: string | null;
  highlight: OntologyGraphHighlight | null;
  onSelectEntity: (id: string) => void;
}) {
  const entityById = useMemo(() => new Map(def.entities.map((e) => [e.id, e])), [def.entities]);

  return (
    <svg className="h-full min-h-[320px] w-full" viewBox="0 0 600 400">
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
          highlight?.relationIds.includes(rel.id) ||
          (highlight?.entityIds.includes(rel.fromEntityId) && highlight.entityIds.includes(rel.toEntityId));
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        return (
          <g key={rel.id}>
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
}: {
  entity: OntologyEntity;
  selected: boolean;
  highlighted: boolean;
  onSelect: () => void;
}) {
  const fill = highlighted ? "#7f1d1d" : entity.color ?? "#3f3f46";
  const stroke = selected ? "#c4b5fd" : highlighted ? "#fca5a5" : "#3f3f46";
  return (
    <g transform={`translate(${entity.position.x}, ${entity.position.y})`} onClick={onSelect} className="cursor-pointer">
      <rect width={100} height={48} rx={10} fill={fill} stroke={stroke} strokeWidth={selected ? 2 : 1} opacity={0.95} />
      <text x={50} y={28} textAnchor="middle" fill="#fff" fontSize={12} fontWeight={500}>
        {entity.label}
      </text>
    </g>
  );
}
