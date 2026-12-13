-- Action Platform durable tables.
-- Runtime SSOT for the current product is the local file store in data/action-platform.
-- Apply this migration only when that store moves to Postgres. RLS is deny-by-default.

create table if not exists public.action_platform_actions (
  id text primary key,
  version text not null,
  creator_id text not null,
  manifest jsonb not null,
  data_mode text not null check (data_mode in ('fixture', 'live')),
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.action_platform_executions (
  id text primary key,
  action_id text not null references public.action_platform_actions (id),
  actor_id text not null,
  status text not null check (status in ('succeeded', 'failed')),
  verified boolean not null,
  output jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists action_platform_executions_action_idx
  on public.action_platform_executions (action_id, created_at desc);

create table if not exists public.action_platform_evidence (
  id text primary key,
  execution_id text not null references public.action_platform_executions (id),
  artifact_sha256 text,
  checks jsonb not null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.action_platform_usage (
  id text primary key,
  action_id text not null,
  creator_id text not null,
  actor_id text not null,
  verified boolean not null,
  units integer not null default 1,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists action_platform_usage_creator_idx
  on public.action_platform_usage (creator_id, created_at desc);

create table if not exists public.action_platform_projects (
  id text primary key,
  owner_id text not null,
  name text not null,
  published_action_id text,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.action_platform_releases (
  id text primary key,
  project_id text not null references public.action_platform_projects (id),
  action_id text not null,
  version text not null,
  verified boolean not null,
  ready_to_publish boolean not null,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.action_platform_actions enable row level security;
alter table public.action_platform_executions enable row level security;
alter table public.action_platform_evidence enable row level security;
alter table public.action_platform_usage enable row level security;
alter table public.action_platform_projects enable row level security;
alter table public.action_platform_releases enable row level security;
