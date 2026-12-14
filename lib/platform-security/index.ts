export { assertActorOwns, assertInquiryListScoped } from "@/lib/platform-security/actor-guard";
export { canViewerSeeResource, isPublicDiscoverable } from "@/lib/platform-security/visibility";
export {
  analyzeHubRlsSql,
  DENY_DEFAULT_TABLES,
  HUB_RLS_MIGRATIONS,
  type MigrationLawCheck,
} from "@/lib/platform-security/rls-migration-law";
