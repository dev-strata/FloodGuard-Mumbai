-- FloodGuard Mumbai (PS-03) — Migration 003: Production Reconciliation & P0 Security Hardening
-- Target: Verified live production database state where:
--   - public.flood_reports exists with depth_unknown (boolean) & reported_depth_cm (NOT NULL)
--   - public.flood_reports.creator_token_hash does NOT exist yet
--   - public.public_flood_reports_view exists with 16 columns (missing depth_unknown)
--   - public.transition_flood_report_atomic(uuid, text, text, text, text, text) exists
--   - public.report_confirmations & public.confirm_flood_report_atomic(uuid, text) do NOT exist yet
--   - SELECT/INSERT/UPDATE/DELETE already revoked from anon/authenticated on base tables; views are SELECT-only
--
-- This migration is incremental, additive/idempotent, preserves existing data,
-- avoids duplicating existing objects, and does NOT auto-execute outside DBA approval.

begin;

-- ---------------------------------------------------------------------------
-- 0. Preflight Verification (Fails safely before mutating anything if preconditions are unmet)
-- ---------------------------------------------------------------------------
do $$
declare
  v_bad_rows integer;
begin
  if to_regclass('public.flood_reports') is null then
    raise exception 'PREFLIGHT_MISSING_TABLE: public.flood_reports does not exist.';
  end if;
  if to_regclass('public.operator_audit_log') is null then
    raise exception 'PREFLIGHT_MISSING_TABLE: public.operator_audit_log does not exist.';
  end if;
  if to_regclass('public.public_flood_reports_view') is null then
    raise exception 'PREFLIGHT_MISSING_VIEW: public.public_flood_reports_view does not exist.';
  end if;
  if to_regprocedure('public.transition_flood_report_atomic(uuid,text,text,text,text,text)') is null then
    raise exception 'PREFLIGHT_MISSING_FUNCTION: public.transition_flood_report_atomic(uuid,text,text,text,text,text) does not exist.';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'flood_reports'
      and column_name = 'depth_unknown'
  ) then
    raise exception 'PREFLIGHT_MISSING_COLUMN: public.flood_reports.depth_unknown expected in verified prod schema.';
  end if;

  select count(*)
  into v_bad_rows
  from public.flood_reports
  where (depth_unknown = true and reported_depth_cm is not null)
     or (
       coalesce(depth_unknown, false) = false
       and (reported_depth_cm is null or reported_depth_cm < 0 or reported_depth_cm > 250)
     );

  if v_bad_rows > 0 then
    raise exception 'PREFLIGHT_CONTRADICTORY_DEPTH_ROWS: Found % contradictory or out-of-range depth row(s) in public.flood_reports; resolve explicitly before enforcing constraint.', v_bad_rows;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. flood_reports: Add creator_token_hash + Nullable Unknown Depth Semantics
-- ---------------------------------------------------------------------------
alter table public.flood_reports
  add column if not exists creator_token_hash text;

alter table public.flood_reports
  alter column depth_unknown set default false;

update public.flood_reports
set depth_unknown = false
where depth_unknown is null;

alter table public.flood_reports
  alter column depth_unknown set not null;

alter table public.flood_reports
  alter column reported_depth_cm drop not null;

do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conrelid = 'public.flood_reports'::regclass
      and conname = 'flood_reports_depth_consistency'
  ) then
    alter table public.flood_reports
      drop constraint flood_reports_depth_consistency;
  end if;

  alter table public.flood_reports
    add constraint flood_reports_depth_consistency
    check (
      (depth_unknown = true and reported_depth_cm is null)
      or (
        depth_unknown = false
        and reported_depth_cm is not null
        and reported_depth_cm >= 0
        and reported_depth_cm <= 250
      )
    );
end $$;

-- ---------------------------------------------------------------------------
-- 2. public.public_flood_reports_view: Preserve columns 1..16 + append depth_unknown (col 17)
-- ---------------------------------------------------------------------------
create or replace view public.public_flood_reports_view
with (security_invoker = false) as
select
  id,
  lat,
  lng,
  location_name,
  ward,
  hazard_type,
  reported_depth_cm,
  severity,
  description,
  vehicle_stuck,
  upvotes,
  evidence_status,
  operational_status,
  verified,
  created_at,
  expires_at,
  depth_unknown
from public.flood_reports
where expires_at > now()
  and evidence_status <> 'rejected'
  and operational_status = 'active';

revoke all on public.public_flood_reports_view from public, anon, authenticated;
grant select on public.public_flood_reports_view to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. public.report_confirmations: Per-device duplicate & race protection
-- ---------------------------------------------------------------------------
create table if not exists public.report_confirmations (
  report_id uuid not null references public.flood_reports(id) on delete cascade,
  voter_hash text not null,
  created_at timestamptz not null default now(),
  primary key (report_id, voter_hash)
);

alter table public.report_confirmations enable row level security;
revoke all on public.report_confirmations from public, anon, authenticated, service_role;
grant select, insert on public.report_confirmations to service_role;

-- ---------------------------------------------------------------------------
-- 4. public.confirm_flood_report_atomic(uuid, text)
--    SECURITY DEFINER with empty search_path; returns complete flood_reports row JSONB
-- ---------------------------------------------------------------------------
create or replace function public.confirm_flood_report_atomic(
  p_report_id uuid,
  p_voter_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec public.flood_reports%rowtype;
begin
  if p_voter_hash is null or p_voter_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'INVALID_VOTER_TOKEN';
  end if;

  select * into v_rec
  from public.flood_reports
  where id = p_report_id
  for update;

  if not found then
    raise exception 'REPORT_NOT_FOUND';
  end if;

  if v_rec.evidence_status = 'rejected'
     or v_rec.operational_status <> 'active'
     or v_rec.expires_at <= pg_catalog.now() then
    raise exception 'REPORT_INELIGIBLE';
  end if;

  if v_rec.creator_token_hash is null
     or pg_catalog.length(pg_catalog.btrim(v_rec.creator_token_hash)) = 0 then
    raise exception 'MISSING_CREATOR_HASH';
  end if;

  if v_rec.creator_token_hash = p_voter_hash then
    raise exception 'SELF_CONFIRM_FORBIDDEN';
  end if;

  begin
    insert into public.report_confirmations (report_id, voter_hash)
    values (p_report_id, p_voter_hash);
  exception when unique_violation then
    raise exception 'ALREADY_CONFIRMED';
  end;

  update public.flood_reports
  set upvotes = upvotes + 1
  where id = p_report_id
  returning * into v_rec;

  return pg_catalog.to_jsonb(v_rec);
end;
$$;

revoke all on function public.confirm_flood_report_atomic(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_flood_report_atomic(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Preserve transition_flood_report_atomic + harden empty search_path
--    (Existing function body already schema-qualifies public.flood_reports and public.operator_audit_log)
-- ---------------------------------------------------------------------------
alter function public.transition_flood_report_atomic(uuid, text, text, text, text, text)
  set search_path = '';

revoke all on function public.transition_flood_report_atomic(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.transition_flood_report_atomic(uuid, text, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. Audit Log Append-Only Protection (Trust boundary: owner/postgres retains DDL control)
-- ---------------------------------------------------------------------------
revoke all privileges on public.operator_audit_log from public, anon, authenticated, service_role;
grant select, insert on public.operator_audit_log to service_role;

create or replace function public.prevent_operator_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'AUDIT_LOG_APPEND_ONLY';
end;
$$;

revoke all on function public.prevent_operator_audit_log_mutation() from public, anon, authenticated;

drop trigger if exists trg_operator_audit_log_append_only on public.operator_audit_log;
create trigger trg_operator_audit_log_append_only
  before update or delete on public.operator_audit_log
  for each row execute function public.prevent_operator_audit_log_mutation();

commit;

-- ===========================================================================
-- POST-MIGRATION VERIFICATION QUERIES (Run read-only after applying above)
-- ===========================================================================
-- 1. Columns on public.flood_reports (creator_token_hash present, reported_depth_cm nullable, depth_unknown not null):
-- select column_name, data_type, is_nullable, column_default
-- from information_schema.columns
-- where table_schema = 'public' and table_name = 'flood_reports'
--   and column_name in ('creator_token_hash', 'depth_unknown', 'reported_depth_cm');
--
-- 2. public_flood_reports_view column order (1..16 preserved, 17 = depth_unknown):
-- select ordinal_position, column_name, data_type
-- from information_schema.columns
-- where table_schema = 'public' and table_name = 'public_flood_reports_view'
-- order by ordinal_position;
--
-- 3. Function config (search_path) and EXECUTE privileges:
-- select p.proname, p.prosecdef, p.proconfig,
--        has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec,
--        has_function_privilege('service_role', p.oid, 'EXECUTE') as service_exec
-- from pg_proc p
-- join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public'
--   and p.proname in ('confirm_flood_report_atomic', 'transition_flood_report_atomic');
--
-- 4. Table privileges & append-only trigger on operator_audit_log and report_confirmations:
-- select grantee, table_name, privilege_type
-- from information_schema.role_table_grants
-- where table_schema = 'public'
--   and table_name in ('report_confirmations', 'operator_audit_log', 'public_flood_reports_view')
-- order by table_name, grantee, privilege_type;
--
-- ===========================================================================
-- SAFE ROLLBACK GUIDANCE (Non-destructive first; DO NOT drop columns with live prod rows blindly)
-- ===========================================================================
-- Step A (Safe/lossless function & trigger revert):
--   drop trigger if exists trg_operator_audit_log_append_only on public.operator_audit_log;
--   drop function if exists public.prevent_operator_audit_log_mutation();
--   drop function if exists public.confirm_flood_report_atomic(uuid, text);
--   alter function public.transition_flood_report_atomic(uuid, text, text, text, text, text) set search_path = public;
--
-- Step B (Restore 16-column view ONLY if rolling back view consumers):
--   create or replace view public.public_flood_reports_view with (security_invoker = false) as
--   select id, lat, lng, location_name, ward, hazard_type, reported_depth_cm, severity,
--          description, vehicle_stuck, upvotes, evidence_status, operational_status, verified,
--          created_at, expires_at
--   from public.flood_reports
--   where expires_at > now() and evidence_status <> 'rejected' and operational_status = 'active';
--   grant select on public.public_flood_reports_view to anon, authenticated;
--
-- Step C (Data-dependent — WARNING: irreversible loss of confirmation history & creator hashes):
--   Only execute if rolling back an unpopulated database or after archiving data:
--   -- drop table if exists public.report_confirmations;
--   -- alter table public.flood_reports drop constraint if exists flood_reports_depth_consistency;
--   -- alter table public.flood_reports drop column if exists creator_token_hash;
