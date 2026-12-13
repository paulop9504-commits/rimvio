import type { OntologyDefinition } from "@/lib/ontology-pool/types";

export const MANUFACTURING_ONTOLOGY: OntologyDefinition = {
  id: "manufacturing.core",
  version: "1.2.0",
  name: "Manufacturing Ontology",
  description: "공장 · 설비 · 제품 · 주문 · 운영 이벤트 관계 (데모)",
  purpose: "생산 지연 원인 분석 등 제조 Agent 시나리오",
  entities: [
    {
      id: "factory",
      label: "공장",
      aliases: ["A공장", "A 공장", "factory"],
      color: "#3b82f6",
      position: { x: 280, y: 200 },
      properties: [
        { id: "factory_id", name: "factory_id", dataType: "string", role: "pk" },
        { id: "name", name: "name", dataType: "string" },
        { id: "location", name: "location", dataType: "string" },
        { id: "capacity", name: "capacity", dataType: "number" },
        { id: "status", name: "status", dataType: "string" },
        { id: "created_at", name: "created_at", dataType: "datetime" },
      ],
    },
    {
      id: "machine",
      label: "설비",
      aliases: ["설비", "machine", "장비"],
      color: "#a855f7",
      position: { x: 120, y: 80 },
      properties: [
        { id: "machine_id", name: "machine_id", dataType: "string", role: "pk" },
        { id: "utilization", name: "utilization", dataType: "number" },
        { id: "status", name: "status", dataType: "string" },
      ],
    },
    {
      id: "product",
      label: "제품",
      color: "#22c55e",
      position: { x: 480, y: 80 },
      properties: [
        { id: "product_id", name: "product_id", dataType: "string", role: "pk" },
        { id: "output_qty", name: "output_qty", dataType: "number" },
      ],
    },
    {
      id: "order",
      label: "주문",
      aliases: ["주문", "order", "납기"],
      color: "#f97316",
      position: { x: 80, y: 280 },
      properties: [
        { id: "order_id", name: "order_id", dataType: "string", role: "pk" },
        { id: "due_date", name: "due_date", dataType: "datetime" },
      ],
    },
    {
      id: "event",
      label: "운영 이벤트",
      color: "#14b8a6",
      position: { x: 400, y: 320 },
      properties: [
        { id: "event_id", name: "event_id", dataType: "string", role: "pk" },
        { id: "kind", name: "kind", dataType: "string" },
        { id: "severity", name: "severity", dataType: "string" },
      ],
    },
  ],
  relations: [
    { id: "r1", fromEntityId: "factory", toEntityId: "machine", label: "보유한다", kind: "owns" },
    { id: "r2", fromEntityId: "machine", toEntityId: "product", label: "생산한다", kind: "produces" },
    { id: "r3", fromEntityId: "order", toEntityId: "product", label: "요구한다", kind: "requires" },
    { id: "r4", fromEntityId: "machine", toEntityId: "event", label: "발생한다", kind: "occurs_at" },
    { id: "r5", fromEntityId: "event", toEntityId: "order", label: "지연 유발", kind: "causes" },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

export function listBuiltinOntologies(): OntologyDefinition[] {
  return [MANUFACTURING_ONTOLOGY];
}

export function getBuiltinOntology(id: string, version?: string): OntologyDefinition | null {
  const hit = listBuiltinOntologies().find((row) => row.id === id);
  if (!hit) return null;
  if (version && hit.version !== version) return { ...hit, version };
  return hit;
}