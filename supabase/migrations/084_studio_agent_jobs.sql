-- Studio coding-agent async Jobs (Phase B).
-- Pattern: PC Local Agent claim/heartbeat (070–074) + fence_token for stale-worker fencing.
-- File store under ACTION_PLATFORM_ROOT/studio-jobs remains offline SSOT; this table is durable dual-write.

create table if not exists public.studio_agent_jobs (
  id text primary key,
  project_id text not null,
  user_id uuid references auth.users (id) on delete set null,
  status text not null
    check (status in (
      'queued',
      'claimed',
      'running',
      'awaiting_approval',
      'completed',
      'failed',
      'cancelled'
    )),
  task_id text not null,
  worker_id text,
  fence_token bigint not null default 0,
  lease_expires_at timestamptz,
  attempt integer not null default 0,
  max_attempts integer not null default 3,
  payload jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  claimed_at timestamptz,
  completed_at timestamptz
);

create index if not exists studio_agent_jobs_project_status_idx
  on public.studio_agent_jobs (project_id, status, created_at asc);

create index if not exists studio_agent_jobs_lease_idx
  on public.studio_agent_jobs (status, lease_expires_at)
  where status in ('claimed', 'running');

create index if not exists studio_agent_jobs_user_idx
  on public.studio_agent_jobs (user_id, created_at desc);

alter table public.studio_agent_jobs enable row level security;

-- Deny-by-default for anon; authenticated may read own rows; writes via service role (API).
create policy "Users read own studio agent jobs"
  on public.studio_agent_jobs for select
  to authenticated
  using (user_id is not null and auth.uid() = user_id);

revoke all on table public.studio_agent_jobs from anon;
revoke insert, update, delete, truncate on table public.studio_agent_jobs from authenticated;
grant select on table public.studio_agent_jobs to authenticated;
