export type * from "@/lib/data-pool/types";
export { queryFacts, utteranceNeedsDataPool, extractEntityHint, defaultMetricIdsForUtterance } from "@/lib/data-pool/access";
export { ingestObservation } from "@/lib/data-pool/ingest";
export { verifyObservationCluster, resolveIndependentRoot } from "@/lib/data-pool/verify";
export { deriveOperatingMargin } from "@/lib/data-pool/derive";
export { seedSamsungElectronicsDemo } from "@/lib/data-pool/seed";
export {
  dataPoolRoot,
  putEntity,
  putMetric,
  putSource,
  getEntity,
  findEntityByNameOrAlias,
  listCanonicalFacts,
  listObservations,
} from "@/lib/data-pool/store";
