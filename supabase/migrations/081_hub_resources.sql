-- Hub resources (Main Agent discovery SSOT when applied).
-- File catalog ACTION_PLATFORM_ROOT remains the offline/dev fallback and blob store.
-- RLS deny-by-default; service role (API) bypasses. Authenticated may read published public rows.

create extension if not exists pgcrypto;

create table if not exists public.hub_resources (
  id uuid primary key default gen_random_uuid(),
  file_key text not null unique,
  resource_type text not null,
  pool text,
  creator_id text not null,
  title text not null,
  description text not null default '',
  status text not null,
  visibility text not null default 'private',
  version text not null,
  payload jsonb not null default '{}'::jsonb,
  verification_status text,
  purpose text,
  published_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  search_tsv tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(description, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(purpose, '')), 'C')
  ) stored
);

create index if not exists hub_resources_type_status_idx
  on public.hub_resources (resource_type, status, visibility);
create index if not exists hub_resources_creator_idx
  on public.hub_resources (creator_id, updated_at desc);
create index if not exists hub_resources_pool_idx
  on public.hub_resources (pool, status);
create index if not exists hub_resources_search_idx
  on public.hub_resources using gin (search_tsv);
create index if not exists hub_resources_payload_idx
  on public.hub_resources using gin (payload);

create table if not exists public.hub_resource_versions (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.hub_resources (id) on delete cascade,
  version text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (resource_id, version)
);

create table if not exists public.hub_resource_relations (
  id uuid primary key default gen_random_uuid(),
  from_file_key text not null,
  to_file_key text not null,
  kind text not null check (
    kind in ('requires', 'produces', 'compatible_with', 'alternative_to', 'validates', 'specializes')
  ),
  created_at timestamptz not null default timezone('utc', now()),
  unique (from_file_key, to_file_key, kind)
);

create index if not exists hub_resource_relations_from_idx
  on public.hub_resource_relations (from_file_key);
create index if not exists hub_resource_relations_to_idx
  on public.hub_resource_relations (to_file_key);

-- pgvector is optional. If the extension is missing, skip embedding column.
do $$
begin
  create extension if not exists vector;
  if exists (select 1 from pg_extension where extname = 'vector') then
    begin
      alter table public.hub_resources
        add column if not exists embedding vector(64);
    exception when others then
      raise notice 'hub_resources.embedding not added: %', sqlerrm;
    end;
  end if;
end
$$;

alter table public.hub_resources enable row level security;
alter table public.hub_resource_versions enable row level security;
alter table public.hub_resource_relations enable row level security;

create policy "hub_resources_read_published"
  on public.hub_resources for select to authenticated
  using (status = 'published' and visibility in ('public', 'unlisted'));

create policy "hub_resources_owner_all"
  on public.hub_resources for all to authenticated
  using (creator_id = auth.uid()::text)
  with check (creator_id = auth.uid()::text);

grant select on public.hub_resources to authenticated;
grant select on public.hub_resource_versions to authenticated;
grant select on public.hub_resource_relations to authenticated;
