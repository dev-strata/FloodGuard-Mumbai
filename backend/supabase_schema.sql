-- FloodGuard Mumbai (PS-03) — Supabase PostGIS + Realtime Authoritative Schema
-- Run in Supabase SQL Editor (also see backend/migrations/001_research_alignment_hardening.sql)

create extension if not exists postgis;

create table if not exists public.flood_reports (
  id uuid primary key default gen_random_uuid(),
  client_report_id text unique,
  creator_token_hash text,
  lat double precision not null check (lat >= 18.85 and lat <= 19.35),
  lng double precision not null check (lng >= 72.70 and lng <= 73.05),
  geom geography(Point, 4326),
  location_name text not null,
  ward text default 'Mumbai',
  hazard_type text not null default 'waterlogging',
  reported_depth_cm double precision check (reported_depth_cm is null or (reported_depth_cm >= 0 and reported_depth_cm <= 250)),
  depth_unknown boolean not null default false,
  constraint flood_reports_depth_consistency check (
    (depth_unknown = true and reported_depth_cm is null)
    or (depth_unknown = false and reported_depth_cm is not null)
  ),
  severity text not null default 'caution',
  description text default '',
  vehicle_stuck boolean not null default false,
  photo_url text,
  upvotes integer not null default 1 check (upvotes >= 1),
  evidence_status text not null default 'reported'
    check (evidence_status in ('reported', 'corroborated', 'verified', 'rejected')),
  operational_status text not null default 'active'
    check (operational_status in ('active', 'resolved')),
  corroboration_reason text,
  operator_notes text default '',
  verified_at timestamptz,
  resolved_at timestamptz,
  status_history jsonb not null default '[]'::jsonb,
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 hours')
);

create unique index if not exists idx_flood_reports_client_id
  on public.flood_reports (client_report_id)
  where client_report_id is not null;
create index if not exists idx_flood_reports_geom on public.flood_reports using gist (geom);
create index if not exists idx_flood_reports_expires on public.flood_reports (expires_at desc);
create index if not exists idx_flood_reports_status on public.flood_reports (evidence_status);

create table if not exists public.simulated_sensor_readings (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  location_name text not null,
  ward text default 'Mumbai',
  lat double precision not null check (lat >= 18.85 and lat <= 19.35),
  lng double precision not null check (lng >= 72.70 and lng <= 73.05),
  depth_cm double precision not null check (depth_cm >= 0 and depth_cm <= 250),
  threshold_cm double precision not null default 25.0,
  threshold_exceeded boolean not null default false,
  is_simulated boolean not null default true check (is_simulated = true),
  source text not null default 'simulated_virtual_sensor',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 hours')
);

create index if not exists idx_sim_sensors_expires on public.simulated_sensor_readings (expires_at desc);

create table if not exists public.incidents (
  id text primary key,
  title text not null,
  location_name text not null,
  ward text not null default 'Mumbai',
  lat double precision not null check (lat >= 18.85 and lat <= 19.35),
  lng double precision not null check (lng >= 72.70 and lng <= 73.05),
  severity text not null check (severity in ('low', 'moderate', 'high', 'severe')),
  trigger_reason text not null default '',
  evidence_classification text not null default 'predicted_risk',
  data_freshness text not null default 'live',
  linked_report_ids jsonb not null default '[]'::jsonb,
  linked_sensor_ids jsonb not null default '[]'::jsonb,
  assigned_task text not null default '',
  assigned_team text not null default '',
  operator_notes text not null default '',
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'rejected')),
  status_history jsonb not null default '[]'::jsonb,
  is_simulated boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_incidents_status on public.incidents (status);

create table if not exists public.prediction_snapshots (
  id text primary key,
  ward text not null,
  target_name text not null,
  lat double precision not null,
  lng double precision not null,
  risk_score double precision not null,
  risk_category text not null,
  model_version text not null,
  horizon text not null default '0-6h',
  data_freshness text not null,
  predicted_flood boolean not null,
  is_simulated boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.flood_archive_events (
  id text primary key,
  event_date text not null,
  ward text not null,
  corridor_name text not null,
  duration_hours double precision not null default 0,
  peak_rainfall_mm_24h double precision not null default 0,
  cause_summary text not null default '',
  record_type text not null default 'historical_reference'
    check (record_type in ('historical_reference', 'recorded_outcome')),
  source_attribution text not null default '',
  is_simulated boolean not null default false check (is_simulated = false),
  created_at timestamptz not null default now()
);

create table if not exists public.incident_outcomes (
  id text primary key,
  prediction_snapshot_id text references public.prediction_snapshots(id) on delete set null,
  incident_id text references public.incidents(id) on delete set null,
  ward text not null,
  location_name text not null,
  predicted_risk_score double precision not null,
  predicted_flood boolean not null,
  actual_flood_occurred boolean not null,
  outcome_source text not null default 'operator_outcome',
  is_simulated boolean not null default false,
  recorded_at timestamptz not null default now()
);

create table if not exists public.operator_audit_log (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  target_id text,
  operator_role text not null default 'civic_operator',
  notes text default '',
  created_at timestamptz not null default now()
);

alter table public.flood_reports enable row level security;
alter table public.simulated_sensor_readings enable row level security;
alter table public.incidents enable row level security;
alter table public.prediction_snapshots enable row level security;
alter table public.flood_archive_events enable row level security;
alter table public.incident_outcomes enable row level security;
alter table public.operator_audit_log enable row level security;

drop policy if exists "Public read flood archive" on public.flood_archive_events;
create policy "Public read flood archive"
  on public.flood_archive_events for select
  to anon, authenticated
  using (true);

revoke all on public.flood_reports from anon, authenticated;
revoke all on public.simulated_sensor_readings from anon, authenticated;
revoke all on public.incidents from anon, authenticated;
revoke all on public.prediction_snapshots from anon, authenticated;
revoke insert, update, delete on public.flood_archive_events from anon, authenticated;
revoke all on public.incident_outcomes from anon, authenticated;
revoke all on public.operator_audit_log from anon, authenticated;

create table if not exists public.report_confirmations (
  report_id uuid not null references public.flood_reports(id) on delete cascade,
  voter_hash text not null,
  created_at timestamptz not null default now(),
  primary key (report_id, voter_hash)
);

alter table public.report_confirmations enable row level security;
revoke all on public.report_confirmations from anon, authenticated;

create or replace view public.public_flood_reports_view
with (security_invoker = false) as
select
  id, lat, lng, location_name, ward, hazard_type, reported_depth_cm, severity,
  description, vehicle_stuck, upvotes, evidence_status, operational_status,
  verified, created_at, expires_at, depth_unknown
from public.flood_reports
where expires_at > now() and evidence_status <> 'rejected' and operational_status = 'active';

create or replace view public.public_simulated_sensors_view
with (security_invoker = false) as
select
  id, device_id, location_name, ward, lat, lng, depth_cm, threshold_cm,
  threshold_exceeded, is_simulated, source, created_at, expires_at
from public.simulated_sensor_readings
where expires_at > now() and is_simulated = true;

create or replace view public.public_incidents_view
with (security_invoker = false) as
select
  id, title, location_name, ward, lat, lng, severity, evidence_classification,
  data_freshness, status, is_simulated, updated_at
from public.incidents
where status <> 'rejected';

grant select on public.public_flood_reports_view to anon, authenticated;
grant select on public.public_simulated_sensors_view to anon, authenticated;
grant select on public.public_incidents_view to anon, authenticated;

create or replace function public.transition_flood_report_atomic(
  p_report_id uuid,
  p_target_evidence_status text default null,
  p_target_operational_status text default null,
  p_actor text default 'civic_operator',
  p_operator_notes text default '',
  p_corroboration_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.flood_reports%rowtype;
  v_now timestamptz := now();
  v_new_evidence text;
  v_new_operational text;
  v_hist jsonb;
  v_action_label text;
begin
  select * into v_row from public.flood_reports where id = p_report_id for update;
  if not found then
    raise exception 'REPORT_NOT_FOUND';
  end if;

  v_new_evidence := coalesce(p_target_evidence_status, v_row.evidence_status);
  v_new_operational := coalesce(p_target_operational_status, v_row.operational_status);

  if v_new_evidence not in ('reported', 'corroborated', 'verified', 'rejected') then
    raise exception 'INVALID_EVIDENCE_STATUS';
  end if;
  if v_new_operational not in ('active', 'resolved') then
    raise exception 'INVALID_OPERATIONAL_STATUS';
  end if;
  if p_target_evidence_status is not null and v_row.evidence_status = 'rejected' and p_target_evidence_status <> 'rejected' then
    raise exception 'INVALID_TRANSITION_FROM_REJECTED';
  end if;

  v_action_label := case when p_target_operational_status = 'resolved' then 'operational_resolved' else 'evidence_' || v_new_evidence end;
  v_hist := coalesce(v_row.status_history, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'status', coalesce(p_target_operational_status, v_new_evidence),
      'timestamp', v_now,
      'actor', p_actor,
      'notes', coalesce(nullif(p_operator_notes, ''), coalesce(p_corroboration_reason, ''))
    )
  );

  update public.flood_reports
  set
    evidence_status = v_new_evidence,
    operational_status = v_new_operational,
    verified = (v_new_evidence = 'verified'),
    verified_at = case when v_new_evidence = 'verified' and verified_at is null then v_now else verified_at end,
    resolved_at = case when v_new_operational = 'resolved' then v_now else resolved_at end,
    corroboration_reason = coalesce(nullif(p_corroboration_reason, ''), corroboration_reason),
    operator_notes = case when p_operator_notes <> '' then left(p_operator_notes, 400) else operator_notes end,
    status_history = v_hist
  where id = p_report_id
  returning * into v_row;

  insert into public.operator_audit_log (action, target_id, operator_role, notes)
  values (v_action_label, p_report_id::text, p_actor, left(coalesce(p_operator_notes, p_corroboration_reason, ''), 400));

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.transition_flood_report_atomic(uuid, text, text, text, text, text) from anon, authenticated;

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

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'flood_reports'
  ) then
    alter publication supabase_realtime add table public.flood_reports;
  end if;
end $$;


grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.flood_reports,
  public.report_confirmations,
  public.operator_audit_log,
  public.simulated_sensor_readings,
  public.incidents,
  public.prediction_snapshots,
  public.flood_archive_events,
  public.incident_outcomes
to service_role;

grant select on
  public.public_flood_reports_view,
  public.public_simulated_sensors_view,
  public.public_incidents_view
to service_role;

grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;