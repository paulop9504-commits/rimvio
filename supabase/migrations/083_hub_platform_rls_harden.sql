-- P4: Hub / Action / Data Pool RLS harden — deny-by-default for anon;
-- authenticated reads only where explicit; writes stay service-role (API dual-write).
-- File catalogs remain offline SSOT. Apply after 081/082 (and 079/080 when present).

create or replace function public._rimvio_revoke_all_if_exists(p_table text, p_role text)
returns void
language plpgsql
as $$
begin
  if to_regclass('public.' || p_table) is null then
    return;
  end if;
  execute format('revoke all on table public.%I from %I', p_table, p_role);
exception
  when undefined_object then
    null;
  when others then
    raise notice 'revoke % from % skipped: %', p_table, p_role, sqlerrm;
end;
$$;

create or replace function public._rimvio_revoke_dml_if_exists(p_table text, p_role text)
returns void
language plpgsql
as $$
begin
  if to_regclass('public.' || p_table) is null then
    return;
  end if;
  execute format(
    'revoke insert, update, delete, truncate on table public.%I from %I',
    p_table,
    p_role
  );
exception
  when undefined_object then
    null;
  when others then
    raise notice 'revoke dml % from % skipped: %', p_table, p_role, sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- Anon: no table access
-- ---------------------------------------------------------------------------
select public._rimvio_revoke_all_if_exists('hub_resources', 'anon');
select public._rimvio_revoke_all_if_exists('hub_resource_versions', 'anon');
select public._rimvio_revoke_all_if_exists('hub_resource_relations', 'anon');
select public._rimvio_revoke_all_if_exists('hub_composition_evidence', 'anon');
select public._rimvio_revoke_all_if_exists('hub_executions', 'anon');

select public._rimvio_revoke_all_if_exists('action_platform_actions', 'anon');
select public._rimvio_revoke_all_if_exists('action_platform_executions', 'anon');
select public._rimvio_revoke_all_if_exists('action_platform_evidence', 'anon');
select public._rimvio_revoke_all_if_exists('action_platform_usage', 'anon');
select public._rimvio_revoke_all_if_exists('action_platform_projects', 'anon');
select public._rimvio_revoke_all_if_exists('action_platform_releases', 'anon');

select public._rimvio_revoke_all_if_exists('dp_entities', 'anon');
select public._rimvio_revoke_all_if_exists('dp_metrics', 'anon');
select public._rimvio_revoke_all_if_exists('dp_data_sources', 'anon');
select public._rimvio_revoke_all_if_exists('dp_source_documents', 'anon');
select public._rimvio_revoke_all_if_exists('dp_raw_ingests', 'anon');
select public._rimvio_revoke_all_if_exists('dp_data_observations', 'anon');
select public._rimvio_revoke_all_if_exists('dp_data_validations', 'anon');
select public._rimvio_revoke_all_if_exists('dp_canonical_facts', 'anon');
select public._rimvio_revoke_all_if_exists('dp_derived_facts', 'anon');
select public._rimvio_revoke_all_if_exists('dp_data_history', 'anon');
select public._rimvio_revoke_all_if_exists('dp_data_contributions', 'anon');

-- ---------------------------------------------------------------------------
-- Hub resources: authenticated SELECT under policies; no DML
-- ---------------------------------------------------------------------------
select public._rimvio_revoke_dml_if_exists('hub_resources', 'authenticated');
select public._rimvio_revoke_dml_if_exists('hub_resource_versions', 'authenticated');
select public._rimvio_revoke_all_if_exists('hub_resource_relations', 'authenticated');

-- Evidence / executions: service role only
select public._rimvio_revoke_all_if_exists('hub_composition_evidence', 'authenticated');
select public._rimvio_revoke_all_if_exists('hub_executions', 'authenticated');

-- Action platform + Data Pool: authenticated nothing (RLS on, no policies)
select public._rimvio_revoke_all_if_exists('action_platform_actions', 'authenticated');
select public._rimvio_revoke_all_if_exists('action_platform_executions', 'authenticated');
select public._rimvio_revoke_all_if_exists('action_platform_evidence', 'authenticated');
select public._rimvio_revoke_all_if_exists('action_platform_usage', 'authenticated');
select public._rimvio_revoke_all_if_exists('action_platform_projects', 'authenticated');
select public._rimvio_revoke_all_if_exists('action_platform_releases', 'authenticated');

select public._rimvio_revoke_all_if_exists('dp_entities', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_metrics', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_data_sources', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_source_documents', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_raw_ingests', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_data_observations', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_data_validations', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_canonical_facts', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_derived_facts', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_data_history', 'authenticated');
select public._rimvio_revoke_all_if_exists('dp_data_contributions', 'authenticated');

-- ---------------------------------------------------------------------------
-- Versions: read published/public|unlisted OR own resources
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.hub_resource_versions') is null then
    return;
  end if;
  drop policy if exists "hub_resource_versions_read_published_or_owner" on public.hub_resource_versions;
  create policy "hub_resource_versions_read_published_or_owner"
    on public.hub_resource_versions for select to authenticated
    using (
      exists (
        select 1
        from public.hub_resources r
        where r.id = hub_resource_versions.resource_id
          and (
            (r.status = 'published' and r.visibility in ('public', 'unlisted'))
            or r.creator_id = auth.uid()::text
          )
      )
    );
  grant select on public.hub_resource_versions to authenticated;
end
$$;

do $$
begin
  if to_regclass('public.hub_resources') is null then
    return;
  end if;
  grant select on public.hub_resources to authenticated;
  comment on table public.hub_resources is
    'Hub resource SSOT when applied. RLS: authenticated read published public/unlisted or owner; writes via service role.';
end
$$;

do $$
begin
  if to_regclass('public.hub_composition_evidence') is not null then
    comment on table public.hub_composition_evidence is
      'Composition evidence. RLS deny-by-default; service role API dual-write only.';
  end if;
  if to_regclass('public.hub_executions') is not null then
    comment on table public.hub_executions is
      'Hub executions. RLS deny-by-default; service role API dual-write only.';
  end if;
end
$$;

drop function if exists public._rimvio_revoke_all_if_exists(text, text);
drop function if exists public._rimvio_revoke_dml_if_exists(text, text);
