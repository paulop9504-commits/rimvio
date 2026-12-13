import { listBuiltinFormulas } from "@/lib/formula-pool/builtins";
import { getResource, putResource } from "@/lib/resource-pools/catalog";
import type { ResourcePassport } from "@/lib/resource-pools/types";

/** Publish builtin Formula definitions into Hub Resource Pool catalog. */
export async function syncFormulaPassports(): Promise<ResourcePassport[]> {
  const out: ResourcePassport[] = [];
  for (const formula of listBuiltinFormulas()) {
    const existing = await getResource("formula", formula.id, formula.version);
    const passport: ResourcePassport = {
      id: formula.id,
      version: formula.version,
      pool: "formula",
      name: formula.name,
      description: formula.description,
      purpose: formula.purpose,
      category: "Finance",
      creatorId: formula.creatorId,
      providerId: formula.providerId,
      license: formula.license,
      verificationStatus: formula.verificationStatus,
      permissions: ["formula.run"],
      compatibility: formula.compatibility,
      usageCount: existing?.usageCount ?? 0,
      updatedAt: new Date().toISOString(),
      related: [{ pool: "data", id: "samsung.financials", version: "1.2.0", label: "sample data binding" }],
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(
          formula.slots.map((slot) => [
            slot.name,
            { type: "string", description: `${slot.metricId} (${slot.valueKind})` },
          ]),
        ),
      },
      outputSchema: {
        type: "object",
        properties: {
          value: { type: "number" },
          unit: { type: "string" },
          metricId: { type: "string" },
        },
      },
    };
    await putResource(passport);
    out.push(passport);
  }
  return out;
}
