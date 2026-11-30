-- FloodGuard Mumbai — Additive & Reversible Migration 002
-- Addresses verification security & data-integrity findings:
--   1. Distinguishes unknown water depth (`depth_unknown = true`, `reported_depth_cm = null`)
--      from explicit zero-depth observations (`depth_unknown = false`, `reported_depth_cm = 0.0`).
--   2. Adds server-side `creator_token_hash` (never exposed publicly) to prevent self-confirmations.
--   3. Creates `public.report_confirmations` with UNIQUE (report_id, voter_hash) & atomic
--      `confirm_flood_report_atomic(uuid, text)` RPC preventing duplicate votes and race conditions.
--   4. Updates `public.public_flood_reports_view` with `depth_unknown` while keeping all internal hashes hidden.

-- ---------------------------------------------------------------------------
-- 1. depth_unknown vs measured/estimated depth + server creator_token_hash
-- ---------------------------------------------------------------------------
alter table public.flood_reports
  add column if not exists depth_unknown boolean not null default false;

alter table public.flood_reports
  add column if not exists creator_token_hash text;

alter table public.flood_reports
  alter column reported_depth_cm drop not null;

update public.flood_reports
set depth_unknown = true
where reported_depth_cm is null and depth_unknown = false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'flood_reports_depth_consistency'
  ) then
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
  end if;
end $$;

-- Append depth_unknown cleanly at the end of public_flood_reports_view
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

grant select on public.public_flood_reports_view to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Unique Report Confirmations (Prevents duplicate + race upvotes)
-- ---------------------------------------------------------------------------
create table if not exists public.report_confirmations (
  report_id uuid not null references public.flood_reports(id) on delete cascade,
  voter_hash text not null,
  created_at timestamptz not null default now(),
  primary key (report_id, voter_hash)
);

alter table public.report_confirmations enable row level security;
revoke all on public.report_confirmations from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Atomic Report Confirmation RPC (Self-check + unique vote + upvotes = upvotes + 1)
-- ---------------------------------------------------------------------------
create or replace function public.confirm_flood_report_atomic(
  p_report_id uuid,
  p_voter_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.flood_reports%rowtype;
begin
  if p_voter_hash is null or length(trim(p_voter_hash)) < 16 then
    raise exception 'INVALID_VOTER_TOKEN';
  end if;

  select * into v_rec
  from public.flood_reports
  where id = p_report_id
  for update;

  if not found then
    raise exception 'REPORT_NOT_FOUND';
  end if;

  if v_rec.creator_token_hash is not null and v_rec.creator_token_hash = p_voter_hash then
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

  return to_jsonb(v_rec);
end;
$$;

revoke all on function public.confirm_flood_report_atomic(uuid, text) from anon, authenticated;
