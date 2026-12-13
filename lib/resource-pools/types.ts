/** Hub Resource Pools — shared versioned resources (not Action-private copies). */

export type ResourcePoolKind =
  | "data"
  | "knowledge"
  | "source"
  | "tool"
  | "skill"
  | "verification"
  | "ontology"
  | "formula"
  | "product"
  | "service"
  | "agent"
  | "workflow"
  | "connector"
  | "test"
  | "evidence"
  | "runtime"
  | "policy"
  | "recovery"
  | "performance";

export type ResourceVerificationStatus =
  | "unverified"
  | "pending"
  | "verified"
  | "trusted"
  | "rejected";

export type ResourcePhase = 1 | 2 | 3;

export type ResourcePassport = {
  id: string;
  version: string;
  pool: ResourcePoolKind;
  name: string;
  description: string;
  purpose: string;
  category?: string;
  creatorId: string;
  providerId: string;
  inputSchema?: Record<string, unknown> | null;
  outputSchema?: Record<string, unknown> | null;
  source?: string;
  license: string;
  verificationStatus: ResourceVerificationStatus;
  permissions: string[];
  compatibility: string[];
  usageCount: number;
  updatedAt: string;
  related?: Array<{ pool: ResourcePoolKind; id: string; version: string; label?: string }>;
  /** Optional pointer into Data Pool entity / package. */
  dataPoolRef?: { entityId?: string; packageId?: string };
};

export type ResourceRef = {
  pool: ResourcePoolKind;
  id: string;
  version: string;
};

export type ProjectResourceManifest = {
  version: 1;
  resources: ResourceRef[];
  updatedAt: string;
};

export const MVP_POOLS: ResourcePoolKind[] = [
  "data",
  "knowledge",
  "source",
  "tool",
  "skill",
  "verification",
];

/** Early Phase-2 pools promoted into active Studio catalog. */
export const EARLY_ACTIVE_POOLS: ResourcePoolKind[] = [
  "formula",
  "ontology",
  "product",
  "service",
  "agent",
];

/** Pools listed/searchable in Studio Resource Pools today. */
export const ACTIVE_POOLS: ResourcePoolKind[] = [...MVP_POOLS, ...EARLY_ACTIVE_POOLS];

export const PHASE2_POOLS: ResourcePoolKind[] = [
  "formula",
  "product",
  "service",
  "agent",
  "workflow",
  "connector",
  "test",
  "evidence",
];

export const PHASE3_POOLS: ResourcePoolKind[] = [
  "runtime",
  "policy",
  "recovery",
  "performance",
];

export const ALL_POOLS: ResourcePoolKind[] = [...MVP_POOLS, ...PHASE2_POOLS, ...PHASE3_POOLS];

export function poolPhase(kind: ResourcePoolKind): ResourcePhase {
  if ((MVP_POOLS as string[]).includes(kind)) return 1;
  if ((EARLY_ACTIVE_POOLS as string[]).includes(kind)) return 2;
  if ((PHASE2_POOLS as string[]).includes(kind)) return 2;
  return 3;
}

export function isActivePool(kind: ResourcePoolKind): boolean {
  return (ACTIVE_POOLS as string[]).includes(kind);
}

export function poolLabel(kind: ResourcePoolKind): string {
  const labels: Record<ResourcePoolKind, string> = {
    data: "Data",
    knowledge: "Knowledge",
    source: "Sources",
    tool: "Tools",
    skill: "Skills",
    verification: "Verification",
    ontology: "Ontology",
    formula: "Formulas",
    product: "Products",
    service: "Services",
    agent: "Agents",
    workflow: "Workflows",
    connector: "Connectors",
    test: "Tests",
    evidence: "Evidence",
    runtime: "Runtime",
    policy: "Policies",
    recovery: "Recovery",
    performance: "Performance",
  };
  return labels[kind];
}

export function refKey(ref: ResourceRef): string {
  return `${ref.pool}:${ref.id}@${ref.version}`;
}

export function parseRefKey(key: string): ResourceRef | null {
  const match = key.match(/^([a-z]+):([a-z0-9._-]+)@(\d+\.\d+\.\d+)$/i);
  if (!match) return null;
  return { pool: match[1] as ResourcePoolKind, id: match[2]!, version: match[3]! };
}
