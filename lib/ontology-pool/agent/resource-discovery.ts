import { queryFacts } from "@/lib/data-pool/access";
import { discoverHubActions } from "@/lib/action-platform/discovery";
import { searchResources } from "@/lib/resource-pools/catalog";
import type { OntologyDefinition } from "@/lib/ontology-pool/types";
import { dataPoolEntityRef } from "@/lib/ontology-pool/agent/resolver";

export async function discoverDataForEntity(
  ontology: OntologyDefinition,
  entityTypeId: string,
): Promise<{
  entityRef: string;
  facts: Awaited<ReturnType<typeof queryFacts>>["facts"];
  derived: Awaited<ReturnType<typeof queryFacts>>["derived"];
  missing: string[];
}> {
  const entity = ontology.entities.find((row) => row.id === entityTypeId);
  const entityRef = dataPoolEntityRef(ontology.id, entityTypeId);
  const metricIds = entity?.properties.filter((p) => p.dataType === "number").map((p) => p.id) ?? [];
  const looked = await queryFacts({
    entityId: entityRef,
    metricIds: metricIds.length > 0 ? metricIds : undefined,
    requireVerified: true,
  });
  if (metricIds.length === 0 && looked.facts.length === 0) {
    return { entityRef, facts: [], derived: [], missing: ["no_metrics_defined"] };
  }
  return {
    entityRef,
    facts: looked.facts,
    derived: looked.derived,
    missing: looked.missing,
  };
}

export async function discoverFormulas(query: string): Promise<Array<{ id: string; version: string; name: string }>> {
  const hits = await searchResources(query);
  return hits
    .filter((row) => row.pool === "formula")
    .map((row) => ({ id: row.id, version: row.version, name: row.name }));
}

export async function discoverActions(
  utterance: string,
  allowExecute: boolean,
): Promise<{ hits: Array<{ actionId: string; name: string }>; blocked: string | null }> {
  const hits = await discoverHubActions(utterance);
  if (!allowExecute) {
    return {
      hits: hits.slice(0, 3).map((row) => ({ actionId: row.actionId, name: row.name })),
      blocked: "action_execute_not_granted",
    };
  }
  return {
    hits: hits.slice(0, 3).map((row) => ({ actionId: row.actionId, name: row.name })),
    blocked: null,
  };
}