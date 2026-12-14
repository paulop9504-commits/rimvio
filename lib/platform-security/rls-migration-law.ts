/**
 * Static law for Hub platform migrations — used by CI without a live Postgres.
 * Live apply is #8; this catches regressions in SQL text.
 */

export const HUB_RLS_MIGRATIONS = [
  "081_hub_resources.sql",
  "082_hub_composition_evidence.sql",
  "083_hub_platform_rls_harden.sql",
] as const;

export const DENY_DEFAULT_TABLES = [
  "hub_composition_evidence",
  "hub_executions",
  "action_platform_actions",
  "action_platform_executions",
  "action_platform_evidence",
  "dp_raw_ingests",
  "dp_canonical_facts",
] as const;

export type MigrationLawCheck = {
  id: string;
  passed: boolean;
  detail: string;
};

export function analyzeHubRlsSql(files: Record<string, string>): MigrationLawCheck[] {
  const checks: MigrationLawCheck[] = [];
  const m081 = files["081_hub_resources.sql"] ?? "";
  const m082 = files["082_hub_composition_evidence.sql"] ?? "";
  const m083 = files["083_hub_platform_rls_harden.sql"] ?? "";

  checks.push({
    id: "081_rls_enabled",
    passed: /enable row level security/i.test(m081) && /hub_resources/i.test(m081),
    detail: "081 must enable RLS on hub_resources",
  });
  checks.push({
    id: "081_published_read_policy",
    passed: /hub_resources_read_published/i.test(m081),
    detail: "081 authenticated may read published public|unlisted",
  });
  checks.push({
    id: "081_no_anon_write_grant",
    passed: !/grant\s+(insert|update|delete|all).*to\s+anon/i.test(m081),
    detail: "081 must not grant write to anon",
  });
  checks.push({
    id: "082_rls_enabled",
    passed:
      /enable row level security/i.test(m082) &&
      /hub_composition_evidence/i.test(m082) &&
      /hub_executions/i.test(m082),
    detail: "082 must enable RLS on evidence + executions",
  });
  checks.push({
    id: "083_revoke_anon",
    passed: /_rimvio_revoke_all_if_exists\('hub_resources',\s*'anon'\)/i.test(m083),
    detail: "083 revokes anon access on hub_resources",
  });
  checks.push({
    id: "083_revoke_evidence_authenticated",
    passed:
      /_rimvio_revoke_all_if_exists\('hub_composition_evidence',\s*'authenticated'\)/i.test(m083) &&
      /_rimvio_revoke_all_if_exists\('hub_executions',\s*'authenticated'\)/i.test(m083),
    detail: "083 evidence/executions are service-role only",
  });
  checks.push({
    id: "083_versions_policy",
    passed: /hub_resource_versions_read_published_or_owner/i.test(m083),
    detail: "083 versions readable when published or owner",
  });
  checks.push({
    id: "083_no_authenticated_dml_hub",
    passed: /_rimvio_revoke_dml_if_exists\('hub_resources',\s*'authenticated'\)/i.test(m083),
    detail: "083 revokes DML on hub_resources from authenticated",
  });

  return checks;
}
