-- Rimvio Data Pool — shared fact infrastructure (Action Hub independent).
-- Dev/CI SSOT may remain file-backed (data/data-pool). Apply when moving to Postgres.
-- RLS deny-by-default; service role / future policies only.

create table if not exists public.dp_entities (
  id text primary key,
  name text not null,
  kind text not null check (kind in ('company', 'security', 'country', 'product', 'other')),
  aliases jsonb not null default '[]'::jsonb,
  identifiers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.dp_metrics (
  id text primary key,
  name text not null,
  description text not null,
  unit text not null,
  value_kind text not null check (value_kind in ('period_fixed', 'point_in_time')),
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.dp_data_sources (
  id text primary key,
  name text not null,
  kind text not null,
  cites_source_id text references public.dp_data_sources (id),
  trust_tier text not null check (trust_tier in ('primary', 'secondary', 'tertiary')),
  url text,
  creator_id text,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.dp_source_documents (
  id text primary key,
  source_id text not null references public.dp_data_sources (id),
  title text not null,
  content_type text not null,
  storage_path text not null,
  sha256 text not null,
  collected_at timestamptz not null,
  published_at timestamptz,
  byte_length bigint not null
);

create table if not exists public.dp_raw_ingests (
  id text primary key,
  source_id text not null references public.dp_data_sources (id),
  document_id text references public.dp_source_documents (id),
  collected_at timestamptz not null,
  payload_kind text not null,
  payload jsonb not null,
  sha256 text not null
);

create table if not exists public.dp_data_observations (
  id text primary key,
  entity_id text not null references public.dp_entities (id),
  metric_id text not null references public.dp_metrics (id),
  value double precision not null,
  unit text not null,
  period text,
  accounting_basis text not null,
  published_at timestamptz,
  collected_at timestamptz not null,
  effective_at timestamptz,
  source_id text not null references public.dp_data_sources (id),
  document_id text references public.dp_source_documents (id),
  raw_ingest_id text not null references public.dp_raw_ingests (id),
  verification_status text not null,
  notes text
);

create index if not exists dp_obs_entity_metric_period_idx
  on public.dp_data_observations (entity_id, metric_id, period);

create table if not exists public.dp_data_validations (
  id text primary key,
  entity_id text not null,
  metric_id text not null,
  period text,
  accounting_basis text not null,
  unit text not null,
  observation_ids jsonb not null,
  independent_root_source_ids jsonb not null,
  status text not null,
  adopted_observation_id text,
  reason text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.dp_canonical_facts (
  id text primary key,
  entity_id text not null references public.dp_entities (id),
  metric_id text not null references public.dp_metrics (id),
  value double precision not null,
  unit text not null,
  period text,
  accounting_basis text not null,
  published_at timestamptz,
  collected_at timestamptz not null,
  effective_at timestamptz,
  source_id text not null,
  validation_id text not null references public.dp_data_validations (id),
  version text not null,
  verification text not null check (verification = 'verified'),
  issued_at timestamptz not null,
  superseded_by text
);

create index if not exists dp_canonical_entity_metric_idx
  on public.dp_canonical_facts (entity_id, metric_id, period);

create table if not exists public.dp_derived_facts (
  id text primary key,
  entity_id text not null,
  metric_id text not null,
  value double precision not null,
  unit text not null,
  effective_at timestamptz not null,
  formula_id text not null,
  formula text not null,
  input_fact_ids jsonb not null,
  input_versions jsonb not null,
  version text not null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.dp_data_history (
  id text primary key,
  at timestamptz not null,
  kind text not null,
  ref_type text not null,
  ref_id text not null,
  detail text not null
);

create table if not exists public.dp_data_contributions (
  id text primary key,
  creator_id text not null,
  source_id text not null,
  observation_ids jsonb not null,
  status text not null,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.dp_entities enable row level security;
alter table public.dp_metrics enable row level security;
alter table public.dp_data_sources enable row level security;
alter table public.dp_source_documents enable row level security;
alter table public.dp_raw_ingests enable row level security;
alter table public.dp_data_observations enable row level security;
alter table public.dp_data_validations enable row level security;
alter table public.dp_canonical_facts enable row level security;
alter table public.dp_derived_facts enable row level security;
alter table public.dp_data_history enable row level security;
alter table public.dp_data_contributions enable row level security;
