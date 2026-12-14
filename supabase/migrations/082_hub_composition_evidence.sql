-- Composition / execution evidence (dual-write from ACTION_PLATFORM_ROOT when service role present).
-- File store remains offline SSOT. Do not delete file catalogs.

create table if not exists public.hub_composition_evidence (
  id text primary key,
  plan_id text not null,
  utterance text not null default '',
  status text not null check (status in ('succeeded', 'failed', 'blocked')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz not null default timezone('utc', now())
);

create index if not exists hub_composition_evidence_plan_idx
  on public.hub_composition_evidence (plan_id, created_at desc);
create index if not exists hub_composition_evidence_status_idx
  on public.hub_composition_evidence (status, created_at desc);
create index if not exists hub_composition_evidence_payload_idx
  on public.hub_composition_evidence using gin (payload);

create table if not exists public.hub_executions (
  id text primary key,
  plan_id text,
  action_id text not null,
  action_version text,
  status text not null,
  outcome text,
  verified boolean not null default false,
  data_mode text,
  evidence_id text,
  failure_reason text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz
);

create index if not exists hub_executions_action_idx
  on public.hub_executions (action_id, created_at desc);
create index if not exists hub_executions_plan_idx
  on public.hub_executions (plan_id);

alter table public.hub_composition_evidence enable row level security;
alter table public.hub_executions enable row level security;

-- Deny-by-default for anon/authenticated; service role bypasses for API dual-write.
grant select on public.hub_composition_evidence to authenticated;
grant select on public.hub_executions to authenticated;
