-- Phase 14: Action Network and Ecosystem Economy (creator identity, publishing, licensing, pricing,
-- usage attribution, billing, append-only ledger, revenue sharing, disputes, payouts).
--
-- Extends, does not duplicate:
--   * Actions stay in action_platform_actions / hub_resources; publications are keyed by (action_id, version)
--     with NO foreign key because the file catalog is SSOT (same stance as 085 action_governance).
--   * Execution evidence stays in action_platform_executions / action_platform_evidence; usage rows only
--     reference execution ids.
--   * Governance stays in action_governance (085). Trust is NOT duplicated here.
--   * Async work still uses studio_agent_jobs (084/085). No new queue.
-- All money is bigint minor units. There is NO payment provider connected: charges and payouts carry a
-- provider_mode, and PAID is impossible unless mode = 'live' with a provider_ref (CHECK below).
-- Table columns are generated from lib/action-platform/action-network/schema.ts and verified by
-- scripts/test-network-store.ts against PGlite. Not applied to a live Supabase project (INACTIVE).
-- Apply after 085.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.network_creators (
  id text primary key,
  user_id text not null,
  kind text not null,
  display_name text not null,
  bio text not null,
  links jsonb not null,
  status text not null,
  tos_version text not null,
  tos_accepted_at timestamptz not null,
  tos_hash text not null,
  tax_country text,
  tax_status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (user_id)
);

create table if not exists public.network_publications (
  id text primary key,
  action_id text not null,
  version text not null,
  creator_id text not null,
  state text not null,
  manifest_hash text not null,
  manifest jsonb not null,
  checklist jsonb not null,
  verification jsonb,
  review jsonb,
  governance_state text,
  security_verdict text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  published_at timestamptz,
  unique (action_id, version)
);

create table if not exists public.network_licenses (
  id text primary key,
  action_id text not null,
  version text not null,
  creator_id text not null,
  kind text not null,
  commercial_use boolean not null,
  redistribution boolean not null,
  modification boolean not null,
  scope text not null,
  term_days bigint,
  valid_from timestamptz not null,
  valid_until timestamptz,
  terms_text text not null,
  terms_hash text not null,
  allowed_user_ids jsonb not null,
  created_at timestamptz not null,
  unique (action_id, version)
);

create table if not exists public.network_license_consents (
  id text primary key,
  license_id text not null,
  user_id text not null,
  terms_hash text not null,
  accepted_at timestamptz not null,
  unique (license_id, user_id)
);

create table if not exists public.network_price_plans (
  id text primary key,
  action_id text not null,
  creator_id text not null,
  price_version bigint not null,
  currency text not null,
  unit text not null,
  amount_minor bigint not null,
  min_minor bigint not null,
  max_minor bigint not null,
  effective_from timestamptz not null,
  supersedes_id text,
  created_at timestamptz not null,
  unique (action_id, price_version)
);

create table if not exists public.network_run_approvals (
  id text primary key,
  user_id text not null,
  action_id text not null,
  action_version text not null,
  price_plan_id text not null,
  currency text not null,
  max_minor bigint not null,
  quantity bigint not null,
  plan_id text,
  node_id text,
  approved_at timestamptz not null,
  expires_at timestamptz not null
);

create table if not exists public.network_usage_events (
  id text primary key,
  idempotency_key text not null,
  user_id text not null,
  execution_id text,
  plan_id text,
  node_id text,
  action_id text not null,
  action_version text not null,
  creator_id text not null,
  license_id text,
  price_plan_id text,
  exec_status text not null,
  verify_status text not null,
  quantity bigint not null,
  billable boolean not null,
  billable_reason text not null,
  amount_minor bigint not null,
  currency text not null,
  charge_id text,
  created_at timestamptz not null,
  unique (idempotency_key)
);

create table if not exists public.network_charges (
  id text primary key,
  usage_id text not null,
  user_id text not null,
  creator_id text not null,
  action_id text not null,
  status text not null,
  amount_minor bigint not null,
  captured_minor bigint not null,
  refunded_minor bigint not null,
  currency text not null,
  provider text not null,
  provider_mode text not null,
  provider_ref text,
  approval_id text,
  idempotency_key text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (usage_id),
  unique (idempotency_key)
);

create table if not exists public.network_ledger (
  id text primary key,
  journal_id text not null,
  seq bigint not null,
  account text not null,
  amount_minor bigint not null,
  currency text not null,
  kind text not null,
  mode text not null,
  charge_id text,
  usage_id text,
  creator_id text,
  action_id text,
  ref_entry_id text,
  period text not null,
  idempotency_key text not null,
  meta jsonb not null,
  created_at timestamptz not null,
  unique (idempotency_key),
  unique (journal_id, seq)
);

create table if not exists public.network_split_policies (
  id text primary key,
  scope text not null,
  scope_id text not null,
  version bigint not null,
  creator_bps bigint not null,
  platform_bps bigint not null,
  effective_from timestamptz not null,
  created_by text not null,
  created_at timestamptz not null,
  unique (scope, scope_id, version)
);

create table if not exists public.network_settlements (
  id text primary key,
  creator_id text not null,
  action_id text not null,
  period text not null,
  currency text not null,
  mode text not null,
  gross_minor bigint not null,
  refunds_minor bigint not null,
  fees_minor bigint not null,
  deductions_minor bigint not null,
  net_minor bigint not null,
  creator_minor bigint not null,
  platform_minor bigint not null,
  policy_id text not null,
  state text not null,
  hold_reason text,
  journal_id text,
  created_at timestamptz not null,
  unique (creator_id, action_id, period, currency, mode)
);

create table if not exists public.network_disputes (
  id text primary key,
  type text not null,
  status text not null,
  filed_by text not null,
  usage_id text,
  charge_id text,
  execution_id text,
  creator_id text,
  action_id text,
  evidence_refs jsonb not null,
  description text not null,
  resolution jsonb,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.network_payouts (
  id text primary key,
  creator_id text not null,
  currency text not null,
  mode text not null,
  status text not null,
  amount_minor bigint not null,
  threshold_minor bigint not null,
  requested_by text not null,
  approved_by text,
  provider_ref text,
  failure_reason text,
  hold_reason text,
  statement jsonb not null,
  idempotency_key text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (idempotency_key)
);

create table if not exists public.network_audit_log (
  id text primary key,
  at timestamptz not null,
  actor_id text not null,
  actor_role text not null,
  event text not null,
  entity_type text not null,
  entity_id text not null,
  detail jsonb not null
);

create table if not exists public.network_webhook_events (
  id text primary key,
  provider text not null,
  provider_event_id text not null,
  signature_ok boolean not null,
  payload_hash text not null,
  processed boolean not null,
  outcome text not null,
  at timestamptz not null,
  unique (provider, provider_event_id)
);

-- ---------------------------------------------------------------------------
-- 2. Integrity: state enums, non-negative integer money, no real PAID without a live provider
-- ---------------------------------------------------------------------------
alter table public.network_creators drop constraint if exists network_creators_kind_check;
alter table public.network_creators add constraint network_creators_kind_check
  check (kind in ('INDIVIDUAL', 'DEVELOPER', 'EXPERT', 'ORGANIZATION'));
alter table public.network_creators drop constraint if exists network_creators_status_check;
alter table public.network_creators add constraint network_creators_status_check
  check (status in ('active', 'suspended'));
alter table public.network_creators drop constraint if exists network_creators_tax_status_check;
alter table public.network_creators add constraint network_creators_tax_status_check
  check (tax_status in ('unknown', 'individual', 'business', 'exempt'));

alter table public.network_publications drop constraint if exists network_publications_state_check;
alter table public.network_publications add constraint network_publications_state_check
  check (state in ('DRAFT', 'VALIDATING', 'UNDER_REVIEW', 'VERIFIED', 'APPROVED', 'PUBLISHED',
                   'REJECTED', 'RESTRICTED', 'SUSPENDED', 'DEPRECATED'));
-- A PUBLISHED / APPROVED version must carry passing verification evidence.
alter table public.network_publications drop constraint if exists network_publications_verified_check;
alter table public.network_publications add constraint network_publications_verified_check
  check (
    state not in ('VERIFIED', 'APPROVED', 'PUBLISHED')
    or (verification is not null and (verification ->> 'verified') = 'true')
  );

alter table public.network_licenses drop constraint if exists network_licenses_kind_check;
alter table public.network_licenses add constraint network_licenses_kind_check
  check (kind in ('FREE', 'PAID_PER_EXECUTION', 'SUBSCRIPTION', 'ENTERPRISE_LICENSE', 'PRIVATE', 'CUSTOM'));
alter table public.network_licenses drop constraint if exists network_licenses_term_check;
alter table public.network_licenses add constraint network_licenses_term_check
  check (valid_until is null or valid_until > valid_from);

alter table public.network_price_plans drop constraint if exists network_price_plans_money_check;
alter table public.network_price_plans add constraint network_price_plans_money_check
  check (
    price_version >= 1
    and currency in ('KRW', 'JPY', 'USD', 'EUR')
    and unit in ('per_execution', 'per_month', 'flat')
    and amount_minor >= 0 and min_minor >= 0
    and max_minor >= min_minor
    and amount_minor between min_minor and max_minor
  );

alter table public.network_run_approvals drop constraint if exists network_run_approvals_check;
alter table public.network_run_approvals add constraint network_run_approvals_check
  check (max_minor >= 0 and quantity >= 1 and expires_at > approved_at and currency in ('KRW', 'JPY', 'USD', 'EUR'));

alter table public.network_usage_events drop constraint if exists network_usage_events_check;
alter table public.network_usage_events add constraint network_usage_events_check
  check (
    exec_status in ('succeeded', 'partial', 'failed', 'blocked')
    and verify_status in ('verified', 'unverified', 'not_run')
    and quantity >= 1
    and amount_minor >= 0
    and (not billable or exec_status <> 'blocked')
  );

alter table public.network_charges drop constraint if exists network_charges_check;
alter table public.network_charges add constraint network_charges_check
  check (
    status in ('PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'VOIDED')
    and provider_mode in ('simulated', 'not_connected', 'live')
    and amount_minor >= 0 and captured_minor >= 0 and refunded_minor >= 0
    and captured_minor <= amount_minor
    and refunded_minor <= captured_minor
    -- nothing can have been captured when no provider was reached
    and (provider_mode <> 'not_connected' or (captured_minor = 0 and status in ('PENDING', 'FAILED', 'VOIDED')))
  );

alter table public.network_ledger drop constraint if exists network_ledger_check;
alter table public.network_ledger add constraint network_ledger_check
  check (
    kind in ('capture', 'processor_fee', 'refund', 'deduction', 'adjustment', 'reversal',
             'settlement_creator', 'settlement_platform', 'payout')
    and mode in ('simulated', 'not_connected', 'live')
    and seq >= 0
    and currency in ('KRW', 'JPY', 'USD', 'EUR')
    and (kind <> 'reversal' or ref_entry_id is not null)
  );

alter table public.network_split_policies drop constraint if exists network_split_policies_check;
alter table public.network_split_policies add constraint network_split_policies_check
  check (
    scope in ('global', 'creator', 'action')
    and version >= 1
    and creator_bps >= 0 and platform_bps >= 0
    and creator_bps + platform_bps = 10000
  );

alter table public.network_settlements drop constraint if exists network_settlements_check;
alter table public.network_settlements add constraint network_settlements_check
  check (
    state in ('SETTLED', 'ON_HOLD')
    and mode in ('simulated', 'not_connected', 'live')
    and gross_minor >= 0 and refunds_minor >= 0 and fees_minor >= 0 and deductions_minor >= 0
    and net_minor = gross_minor - refunds_minor - fees_minor - deductions_minor
    and creator_minor >= 0 and platform_minor >= 0
    and creator_minor + platform_minor = greatest(net_minor, 0)
  );

alter table public.network_disputes drop constraint if exists network_disputes_check;
alter table public.network_disputes add constraint network_disputes_check
  check (
    type in ('FAILED_RUN', 'QUALITY', 'VERIFICATION_ERROR', 'WRONG_BILLING', 'DUPLICATE_BILLING',
             'LICENSE_VIOLATION', 'IP_CLAIM', 'SECURITY')
    and status in ('OPEN', 'INVESTIGATING', 'RESOLVED_REFUND', 'RESOLVED_NO_ACTION',
                   'RESOLVED_RESTRICTED', 'REJECTED')
  );

alter table public.network_payouts drop constraint if exists network_payouts_check;
alter table public.network_payouts add constraint network_payouts_check
  check (
    status in ('NOT_ELIGIBLE', 'PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'FAILED', 'ON_HOLD')
    and mode in ('simulated', 'not_connected', 'live')
    and amount_minor >= 0 and threshold_minor >= 0
    -- PAID is only ever real: a simulated / not-connected payout can never be stored as PAID
    and (status <> 'PAID' or (mode = 'live' and provider_ref is not null))
  );

-- ---------------------------------------------------------------------------
-- 3. Append-only tables + balanced ledger journals
-- ---------------------------------------------------------------------------
create or replace function public.network_forbid_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception '% is append-only: use a reversing or adjusting row', tg_table_name
    using errcode = '23000';
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'network_licenses', 'network_license_consents', 'network_price_plans', 'network_run_approvals', 'network_usage_events',
    'network_ledger', 'network_split_policies', 'network_settlements', 'network_audit_log',
    'network_webhook_events'
  ]
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_no_update', t);
    execute format(
      'create trigger %I before update or delete on public.%I for each row execute function public.network_forbid_mutation()',
      t || '_no_update', t
    );
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format(
      'create trigger %I before truncate on public.%I for each statement execute function public.network_forbid_mutation()',
      t || '_no_truncate', t
    );
  end loop;
end;
$$;

create or replace function public.network_check_journal_balanced()
returns trigger
language plpgsql
as $$
declare
  total bigint;
begin
  select coalesce(sum(amount_minor), 0) into total
  from public.network_ledger
  where journal_id = new.journal_id;
  if total <> 0 then
    raise exception 'ledger journal % is not balanced (sum=%)', new.journal_id, total
      using errcode = '23514';
  end if;
  return null;
end;
$$;

drop trigger if exists network_ledger_balanced on public.network_ledger;
create constraint trigger network_ledger_balanced
  after insert on public.network_ledger
  deferrable initially deferred
  for each row execute function public.network_check_journal_balanced();

-- ---------------------------------------------------------------------------
-- 4. Indexes
-- ---------------------------------------------------------------------------
create index if not exists network_publications_creator_idx on public.network_publications (creator_id, updated_at desc);
create index if not exists network_publications_state_idx on public.network_publications (state, action_id);
create index if not exists network_licenses_creator_idx on public.network_licenses (creator_id);
create index if not exists network_price_plans_action_idx on public.network_price_plans (action_id, price_version desc);
create index if not exists network_usage_creator_idx on public.network_usage_events (creator_id, created_at desc);
create index if not exists network_usage_user_idx on public.network_usage_events (user_id, created_at desc);
create index if not exists network_usage_action_idx on public.network_usage_events (action_id, created_at desc);
create index if not exists network_charges_user_idx on public.network_charges (user_id, created_at desc);
create index if not exists network_charges_creator_idx on public.network_charges (creator_id, created_at desc);
create index if not exists network_ledger_creator_period_idx on public.network_ledger (creator_id, period);
create index if not exists network_ledger_charge_idx on public.network_ledger (charge_id);
create index if not exists network_ledger_account_idx on public.network_ledger (account);
create index if not exists network_settlements_creator_idx on public.network_settlements (creator_id, period);
create index if not exists network_disputes_creator_idx on public.network_disputes (creator_id, created_at desc);
create index if not exists network_disputes_filer_idx on public.network_disputes (filed_by, created_at desc);
create index if not exists network_payouts_creator_idx on public.network_payouts (creator_id, created_at desc);
create index if not exists network_audit_entity_idx on public.network_audit_log (entity_type, entity_id, at);

-- ---------------------------------------------------------------------------
-- 5. RLS: deny by default; writes only through the service role (server-side money math)
-- ---------------------------------------------------------------------------
create or replace function public.network_owns_creator(p_creator_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.network_creators c
    where c.id = p_creator_id and c.user_id = auth.uid()::text
  );
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'network_creators', 'network_publications', 'network_licenses', 'network_license_consents',
    'network_price_plans', 'network_run_approvals', 'network_usage_events', 'network_charges', 'network_ledger',
    'network_split_policies', 'network_settlements', 'network_disputes', 'network_payouts',
    'network_audit_log', 'network_webhook_events'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on table public.%I from authenticated', t);
  end loop;
end;
$$;

-- audit log + webhook events hold investigation detail and provider payload hashes: service role only
revoke all on table public.network_audit_log from authenticated;
revoke all on table public.network_webhook_events from authenticated;

drop policy if exists "network creators: own" on public.network_creators;
create policy "network creators: own" on public.network_creators
  for select to authenticated using (user_id = auth.uid()::text);

drop policy if exists "network publications: own creator" on public.network_publications;
create policy "network publications: own creator" on public.network_publications
  for select to authenticated using (public.network_owns_creator(creator_id));

drop policy if exists "network licenses: own creator" on public.network_licenses;
create policy "network licenses: own creator" on public.network_licenses
  for select to authenticated using (public.network_owns_creator(creator_id));

drop policy if exists "network consents: own" on public.network_license_consents;
create policy "network consents: own" on public.network_license_consents
  for select to authenticated using (user_id = auth.uid()::text);

drop policy if exists "network price plans: own creator" on public.network_price_plans;
create policy "network price plans: own creator" on public.network_price_plans
  for select to authenticated using (public.network_owns_creator(creator_id));

drop policy if exists "network approvals: own consumer" on public.network_run_approvals;
create policy "network approvals: own consumer" on public.network_run_approvals
  for select to authenticated using (user_id = auth.uid()::text);

-- A consumer sees their own usage and charges; a creator never sees consumer rows (aggregates come from the API).
drop policy if exists "network usage: own consumer" on public.network_usage_events;
create policy "network usage: own consumer" on public.network_usage_events
  for select to authenticated using (user_id = auth.uid()::text);

drop policy if exists "network charges: own consumer" on public.network_charges;
create policy "network charges: own consumer" on public.network_charges
  for select to authenticated using (user_id = auth.uid()::text);

drop policy if exists "network ledger: own creator" on public.network_ledger;
create policy "network ledger: own creator" on public.network_ledger
  for select to authenticated using (creator_id is not null and public.network_owns_creator(creator_id));

drop policy if exists "network split policies: readable terms" on public.network_split_policies;
create policy "network split policies: readable terms" on public.network_split_policies
  for select to authenticated using (true);

drop policy if exists "network settlements: own creator" on public.network_settlements;
create policy "network settlements: own creator" on public.network_settlements
  for select to authenticated using (public.network_owns_creator(creator_id));

drop policy if exists "network disputes: filer or creator" on public.network_disputes;
create policy "network disputes: filer or creator" on public.network_disputes
  for select to authenticated
  using (filed_by = auth.uid()::text or (creator_id is not null and public.network_owns_creator(creator_id)));

drop policy if exists "network payouts: own creator" on public.network_payouts;
create policy "network payouts: own creator" on public.network_payouts
  for select to authenticated using (public.network_owns_creator(creator_id));

grant select on table
  public.network_creators, public.network_publications, public.network_licenses,
  public.network_license_consents, public.network_price_plans, public.network_run_approvals, public.network_usage_events,
  public.network_charges, public.network_ledger, public.network_split_policies,
  public.network_settlements, public.network_disputes, public.network_payouts
to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Public Hub listing: published versions only, safe columns only (no manifest, no review notes)
-- ---------------------------------------------------------------------------
create or replace view public.network_public_listings as
select
  p.id as publication_id,
  p.action_id,
  p.version,
  p.creator_id,
  c.display_name as creator_name,
  c.kind as creator_kind,
  p.published_at,
  l.kind as license_kind,
  l.commercial_use,
  pp.currency as price_currency,
  pp.unit as price_unit,
  pp.amount_minor as price_amount_minor,
  pp.min_minor as price_min_minor,
  pp.max_minor as price_max_minor
from public.network_publications p
join public.network_creators c on c.id = p.creator_id and c.status = 'active'
left join public.network_licenses l on l.action_id = p.action_id and l.version = p.version
left join lateral (
  select * from public.network_price_plans x
  where x.action_id = p.action_id and x.effective_from <= timezone('utc', now())
  order by x.price_version desc limit 1
) pp on true
where p.state = 'PUBLISHED';

revoke all on table public.network_public_listings from anon;
grant select on table public.network_public_listings to authenticated;

comment on table public.network_ledger is
  'Append-only double-entry ledger. Every journal sums to zero (deferred constraint trigger). Corrections are reversal/adjustment rows.';
comment on table public.network_payouts is
  'PAID requires mode=live and a provider_ref. With no connected provider payouts stop at APPROVED.';
