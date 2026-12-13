import { listCanonicalFacts } from "@/lib/data-pool/store";
import type { ResourcePassport, ResourcePoolKind, ResourceRef } from "@/lib/resource-pools/types";
import { ACTIVE_POOLS, isActivePool } from "@/lib/resource-pools/types";
import { ensureDir, platformRoot, readJson, safeSegment, writeJson } from "@/lib/action-platform/store";
import path from "node:path";

function catalogRoot(): string {
  return path.join(platformRoot(), "resource-pools");
}

function resourcePath(pool: ResourcePoolKind, id: string, version: string): string {
  return path.join(catalogRoot(), safeSegment(pool), safeSegment(id), `${safeSegment(version)}.json`);
}

export async function putResource(resource: ResourcePassport): Promise<void> {
  await writeJson(resourcePath(resource.pool, resource.id, resource.version), resource);
  await writeJson(
    path.join(catalogRoot(), safeSegment(resource.pool), safeSegment(resource.id), "latest.json"),
    resource,
  );
  const { syncPassportToPostgres } = await import("@/lib/hub-resource-db/sync");
  await syncPassportToPostgres(resource);
}

export async function getResource(
  pool: ResourcePoolKind,
  id: string,
  version?: string,
): Promise<ResourcePassport | null> {
  if (version) return readJson(resourcePath(pool, id, version));
  return readJson(path.join(catalogRoot(), safeSegment(pool), safeSegment(id), "latest.json"));
}

export async function listResources(pool?: ResourcePoolKind): Promise<ResourcePassport[]> {
  const { listChildDirs } = await import("@/lib/action-platform/store");
  const pools = pool ? [pool] : ACTIVE_POOLS;
  const out: ResourcePassport[] = [];
  for (const kind of pools) {
    if (!isActivePool(kind)) continue;
    const ids = await listChildDirs(path.join(catalogRoot(), safeSegment(kind)));
    for (const id of ids) {
      const latest = await readJson<ResourcePassport>(
        path.join(catalogRoot(), safeSegment(kind), safeSegment(id), "latest.json"),
      );
      if (latest) out.push(latest);
    }
  }
  return out.sort((a, b) => a.pool.localeCompare(b.pool) || a.name.localeCompare(b.name));
}

export async function searchResources(query: string): Promise<ResourcePassport[]> {
  const q = query.trim().toLowerCase();
  const all = await listResources();
  if (!q) return all;
  return all.filter(
    (row) =>
      row.id.toLowerCase().includes(q) ||
      row.name.toLowerCase().includes(q) ||
      row.description.toLowerCase().includes(q) ||
      row.category?.toLowerCase().includes(q) ||
      row.purpose.toLowerCase().includes(q),
  );
}

export async function resolveRef(ref: ResourceRef): Promise<ResourcePassport | null> {
  return getResource(ref.pool, ref.id, ref.version);
}

/** Seed MVP catalog (idempotent demo resources). */
export async function seedMvpResourceCatalog(): Promise<ResourcePassport[]> {
  await ensureDir(catalogRoot());
  const now = new Date().toISOString();

  const resources: ResourcePassport[] = [
    {
      id: "samsung.financials",
      version: "1.2.0",
      pool: "data",
      name: "Samsung Electronics_financials",
      description: "Verified financial series for Samsung Electronics (Data Pool backed).",
      purpose: "Equity / corporate analysis Actions",
      category: "Finance",
      creatorId: "finance-team",
      providerId: "rimvio-data",
      source: "DART / Data Pool canonical",
      license: "CC BY 4.0",
      verificationStatus: "trusted",
      permissions: ["data.read.verified"],
      compatibility: ["action@1", "formula.finance", "skill.corp-analysis"],
      usageCount: 128,
      updatedAt: now,
      dataPoolRef: { entityId: "KRX:005930" },
      related: [
        { pool: "formula", id: "finance.per", version: "1.0.0", label: "PER_계산식" },
        { pool: "knowledge", id: "finance.analysis-guide", version: "1.1.0", label: "재무분석_가이드" },
        { pool: "tool", id: "web.search", version: "2.3.0", label: "web_search" },
      ],
      outputSchema: { type: "object", properties: { revenue: { type: "number" }, period: { type: "string" } } },
    },
    {
      id: "kospi.market-data",
      version: "1.0.0",
      pool: "data",
      name: "KOSPI_market_data",
      description: "KOSPI index sample series for relative performance.",
      purpose: "Market context for equity Actions",
      category: "Finance",
      creatorId: "market-desk",
      providerId: "rimvio-data",
      source: "Exchange feed (demo)",
      license: "Proprietary-demo",
      verificationStatus: "verified",
      permissions: ["data.read.verified"],
      compatibility: ["action@1"],
      usageCount: 44,
      updatedAt: now,
    },
    {
      id: "finance.analysis-guide",
      version: "1.1.0",
      pool: "knowledge",
      name: "재무분석_가이드",
      description: "Playbook for reading financial statements in Rimvio Actions.",
      purpose: "Guide Skill / Agent interpretation after verified facts",
      category: "Finance",
      creatorId: "knowledge-team",
      providerId: "rimvio-knowledge",
      source: "Internal playbook",
      license: "CC BY 4.0",
      verificationStatus: "verified",
      permissions: ["knowledge.read"],
      compatibility: ["skill.corp-analysis", "data.finance"],
      usageCount: 90,
      updatedAt: now,
    },
    {
      id: "dart.official",
      version: "1.0.0",
      pool: "source",
      name: "DART Official Filing",
      description: "Primary official-filing source passport for KR issuers.",
      purpose: "Independence root for Data Pool verification",
      creatorId: "rimvio",
      providerId: "dart",
      source: "https://dart.fss.or.kr",
      license: "Public-regulatory",
      verificationStatus: "trusted",
      permissions: ["source.read"],
      compatibility: ["data.finance"],
      usageCount: 200,
      updatedAt: now,
    },
    {
      id: "web.search",
      version: "2.3.0",
      pool: "tool",
      name: "web_search",
      description: "Outbound web search tool (requires network approval).",
      purpose: "Supplement verified facts with public context",
      creatorId: "rimvio",
      providerId: "rimvio-tools",
      license: "Rimvio-Tool",
      verificationStatus: "verified",
      permissions: ["network.search"],
      compatibility: ["action@1"],
      usageCount: 512,
      updatedAt: now,
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      outputSchema: { type: "object", properties: { results: { type: "array" } } },
    },
    {
      id: "corp-analysis.expert",
      version: "2.5.0",
      pool: "skill",
      name: "기업분석_전문가",
      description: "Skill pack: how to structure corporate analysis from verified Data + Formulas.",
      purpose: "Agent skill routing for equity analysis",
      creatorId: "skill-lab",
      providerId: "rimvio-skills",
      license: "Rimvio-Skill",
      verificationStatus: "verified",
      permissions: ["skill.use"],
      compatibility: ["knowledge.finance", "data.finance"],
      usageCount: 77,
      updatedAt: now,
    },
    {
      id: "finance.cross-check",
      version: "1.0.0",
      pool: "verification",
      name: "Finance Cross-Check",
      description: "Independence-aware validation recipe for financial observations.",
      purpose: "Verification Pool binding for Data issue gate",
      creatorId: "rimvio",
      providerId: "rimvio-verify",
      license: "Rimvio-Verify",
      verificationStatus: "trusted",
      permissions: ["verification.run"],
      compatibility: ["data.finance", "source.official"],
      usageCount: 33,
      updatedAt: now,
    },
  ];

  for (const resource of resources) {
    await putResource(resource);
  }

  const { syncFormulaPassports } = await import("@/lib/formula-pool");
  const { syncOntologyPassports } = await import("@/lib/ontology-pool");
  await syncFormulaPassports();
  await syncOntologyPassports();

  // Soft usage bump from Data Pool if facts exist
  try {
    const facts = await listCanonicalFacts({ entityId: "KRX:005930" });
    if (facts.length > 0) {
      const fin = await getResource("data", "samsung.financials");
      if (fin) {
        fin.usageCount += 1;
        fin.updatedAt = new Date().toISOString();
        await putResource(fin);
      }
    }
  } catch {
    /* optional */
  }

  return listResources();
}
