-- Studio Phase 11 (Knowledge Learning) · 12 (Action Trust & Governance) · 13 (Composition).
--
-- Extends, does not duplicate:
--   * Async work reuses `studio_agent_jobs` (084 — PC Local Agent 070–074 claim/lease/fence pattern).
--     Only a `job_kind` column is added; there is no second queue table.
--   * Actions stay in `action_platform_actions` / `hub_resources`; governance is a sidecar keyed by
--     (action_id, version) with NO foreign key, because the file catalog is SSOT and an Action may exist
--     there before it is mirrored to Postgres.
--   * Evidence / executions stay in `action_platform_evidence` / `action_platform_executions`.
-- File stores under ACTION_PLATFORM_ROOT remain the offline SSOT; these tables are best-effort dual-write.
-- Apply after 084.

-- ---------------------------------------------------------------------------
-- 1. Shared async queue: workload kind
-- ---------------------------------------------------------------------------
-- task_id stays NOT NULL and is the 1:1 subject id: coding task id, knowledge record id, or composition run id.
alter table public.studio_agent_jobs
  add column if not exists job_kind text not null default 'coding_agent';

alter table public.studio_agent_jobs
  drop constraint if exists studio_agent_jobs_job_kind_check;
alter table public.studio_agent_jobs
  add constraint studio_agent_jobs_job_kind_check
  check (job_kind in ('coding_agent', 'knowledge_learning', 'composition'));

create index if not exists studio_agent_jobs_kind_status_idx
  on public.studio_agent_jobs (job_kind, status, created_at asc);

comment on column public.studio_agent_jobs.job_kind is
  'Workload kind on the shared Studio queue. task_id = coding task | knowledge record | composition run id.';

-- ---------------------------------------------------------------------------
-- 2. Phase 11 — Knowledge records
-- ---------------------------------------------------------------------------
create table if not exists public.studio_knowledge_records (
  id text primary key,
  project_id text not null,
  user_id uuid references auth.users (id) on delete set null,
  title text not null,
  lifecycle text not null
    check (lifecycle in ('DRAFT', 'NEEDS_REVIEW', 'TESTING', 'VERIFIED', 'FAILED', 'APPROVED', 'PUBLISHED')),
  job_status text not null
    check (job_status in (
      'QUEUED', 'EXTRACTING', 'STRUCTURING', 'GENERATING', 'TESTING', 'VERIFYING',
      'WAITING_FOR_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED'
    )),
  version text not null default '0.1.0',
  content_hash text,
  -- Inputs are masked (secrets / PII) before persist.
  inputs jsonb not null default '[]'::jsonb,
  extraction jsonb,
  candidates jsonb not null default '[]'::jsonb,
  mock_test_result jsonb,
  -- Real test is `skipped` when the environment cannot run it; never stored as success.
  real_test_result jsonb,
  approval jsonb not null default '{"status":"pending"}'::jsonb,
  evidence_refs jsonb not null default '[]'::jsonb,
  version_history jsonb not null default '[]'::jsonb,
  published_action_id text,
  published_version text,
  message text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  cancelled_at timestamptz
);

create index if not exists studio_knowledge_records_project_idx
  on public.studio_knowledge_records (project_id, updated_at desc);
create index if not exists studio_knowledge_records_user_idx
  on public.studio_knowledge_records (user_id, updated_at desc);
create index if not exists studio_knowledge_records_published_idx
  on public.studio_knowledge_records (published_action_id)
  where published_action_id is not null;

-- Knowledge <-> Action is many-to-many.
create table if not exists public.studio_knowledge_action_links (
  knowledge_id text not null references public.studio_knowledge_records (id) on delete cascade,
  candidate_id text not null,
  action_id text,
  relation text not null check (relation in ('derived_from', 'implements')),
  created_at timestamptz not null default timezone('utc', now()),
  primary key (knowledge_id, candidate_id, relation)
);

create index if not exists studio_knowledge_action_links_action_idx
  on public.studio_knowledge_action_links (action_id)
  where action_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Phase 12 — Governance sidecar (quality indicators ≠ safety certificate)
-- ---------------------------------------------------------------------------
create table if not exists public.action_governance (
  action_id text not null,
  version text not null,
  state text not null
    check (state in ('DRAFT', 'IN_REVIEW', 'APPROVED', 'RESTRICTED', 'SUSPENDED', 'DEPRECATED', 'REJECTED')),
  -- Security verdict is stored apart from the trust score: a high score never overrides BLOCKED.
  security_verdict text
    check (security_verdict is null or security_verdict in ('SAFE_TO_REVIEW', 'WARNING', 'BLOCKED', 'NEEDS_MANUAL_REVIEW')),
  blocks_distribution boolean not null default false,
  trust_score numeric(5, 2) check (trust_score is null or (trust_score >= 0 and trust_score <= 100)),
  identity jsonb not null default '{}'::jsonb,
  provenance jsonb not null default '{}'::jsonb,
  security jsonb,
  trust jsonb,
  analytics jsonb not null default '{}'::jsonb,
  incidents jsonb not null default '[]'::jsonb,
  state_history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (action_id, version)
);

create index if not exists action_governance_state_idx
  on public.action_governance (state, updated_at desc);
create index if not exists action_governance_blocked_idx
  on public.action_governance (action_id)
  where blocks_distribution;

comment on table public.action_governance is
  'Phase 12 governance sidecar. trust_score = quality indicators, NOT a safety certificate. '
  'Keyed by (action_id, version) with no FK: the file catalog is SSOT. Service-role API only.';

-- ---------------------------------------------------------------------------
-- 4. Phase 13 — Composition runs
-- ---------------------------------------------------------------------------
create table if not exists public.studio_composition_runs (
  id text primary key,
  project_id text not null,
  user_id uuid references auth.users (id) on delete set null,
  goal text not null,
  status text not null
    check (status in (
      'queued', 'planning', 'awaiting_clarification', 'awaiting_approval',
      'executing', 'recovering', 'verifying', 'completed', 'failed', 'cancelled'
    )),
  understanding jsonb,
  ranked jsonb not null default '[]'::jsonb,
  plan jsonb,
  -- Each step: ok, mock (fixture data), evidence refs. A step without evidence fails verification.
  step_results jsonb not null default '[]'::jsonb,
  replan_log jsonb not null default '[]'::jsonb,
  final_verification jsonb,
  approval jsonb,
  message text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists studio_composition_runs_project_idx
  on public.studio_composition_runs (project_id, updated_at desc);
create index if not exists studio_composition_runs_user_idx
  on public.studio_composition_runs (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- 5. RLS — deny-by-default; owner reads own rows; writes via service role (API dual-write)
-- ---------------------------------------------------------------------------
alter table public.studio_knowledge_records enable row level security;
alter table public.studio_knowledge_action_links enable row level security;
alter table public.action_governance enable row level security;
alter table public.studio_composition_runs enable row level security;

revoke all on table public.studio_knowledge_records from anon;
revoke all on table public.studio_knowledge_action_links from anon;
revoke all on table public.action_governance from anon;
revoke all on table public.studio_composition_runs from anon;

revoke insert, update, delete, truncate on table public.studio_knowledge_records from authenticated;
revoke insert, update, delete, truncate on table public.studio_knowledge_action_links from authenticated;
revoke insert, update, delete, truncate on table public.studio_composition_runs from authenticated;
-- Governance holds security findings and incidents: no direct authenticated access at all.
revoke all on table public.action_governance from authenticated;

drop policy if exists "Users read own studio knowledge records" on public.studio_knowledge_records;
create policy "Users read own studio knowledge records"
  on public.studio_knowledge_records for select
  to authenticated
  using (user_id is not null and auth.uid() = user_id);

drop policy if exists "Users read own studio knowledge links" on public.studio_knowledge_action_links;
create policy "Users read own studio knowledge links"
  on public.studio_knowledge_action_links for select
  to authenticated
  using (
    exists (
      select 1
      from public.studio_knowledge_records r
      where r.id = studio_knowledge_action_links.knowledge_id
        and r.user_id is not null
        and r.user_id = auth.uid()
    )
  );

drop policy if exists "Users read own studio composition runs" on public.studio_composition_runs;
create policy "Users read own studio composition runs"
  on public.studio_composition_runs for select
  to authenticated
  using (user_id is not null and auth.uid() = user_id);

grant select on table public.studio_knowledge_records to authenticated;
grant select on table public.studio_knowledge_action_links to authenticated;
grant select on table public.studio_composition_runs to authenticated;
