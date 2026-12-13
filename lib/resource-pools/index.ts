export type * from "@/lib/resource-pools/types";
export {
  MVP_POOLS,
  EARLY_ACTIVE_POOLS,
  ACTIVE_POOLS,
  PHASE2_POOLS,
  PHASE3_POOLS,
  ALL_POOLS,
  poolPhase,
  poolLabel,
  isActivePool,
  refKey,
  parseRefKey,
} from "@/lib/resource-pools/types";
export {
  putResource,
  getResource,
  listResources,
  searchResources,
  resolveRef,
  seedMvpResourceCatalog,
} from "@/lib/resource-pools/catalog";
export {
  RESOURCES_MANIFEST_PATH,
  readProjectResourceManifest,
  writeProjectResourceManifest,
  attachProjectResource,
  detachProjectResource,
  listAttachedResources,
  recordResourceUsage,
} from "@/lib/resource-pools/project-refs";
