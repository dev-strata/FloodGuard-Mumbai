-- FloodGuard Mumbai (PS-03) — Supabase PostGIS + Realtime Schema (Phase 4 Hardened)
-- Run in Supabase SQL Editor (100% Free Tier compatible)

create extension if not exists postgis;

create table if not exists public.flood_reports (
  id uuid primary key default gen_random_uuid(),
  client_report_id text unique,
  lat double precision not null check (lat >= 18.85 and lat <= 19.35),
  lng double precision not null check (lng >= 72.70 and lng <= 73.05),
  geom geography(Point, 4326),
  location_name text not null,
  ward text default 'Mumbai',
  hazard_type text not null default 'waterlogging',
  reported_depth_cm double precision not null check (reported_depth_cm >= 0 and reported_depth_cm <= 250),
  severity text not null default 'caution',
  description text default '',
  vehicle_stuck boolean not null default false,
  photo_url text,
  upvotes integer not null default 1 check (upvotes >= 1),
  evidence_status text not null default 'reported'
    check (evidence_status in ('reported', 'corroborated', 'verified', 'resolved', 'rejected')),
  corroboration_reason text,
  operator_notes text default '',
  verified_at timestamptz,
  resolved_at timestamptz,
  status_history jsonb not null default '[]'::jsonb,
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 hours')
);

alter table public.flood_reports
  drop column if exists reporter_name,
  drop column if exists contact_number,
  add column if not exists client_report_id text,
  add column if not exists hazard_type text not null default 'waterlogging',
  add column if not exists evidence_status text not null default 'reported',
  add column if not exists corroboration_reason text,
  add column if not exists operator_notes text default '',
  add column if not exists verified_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists status_history jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'flood_reports_evidence_status_check'
  ) then
    alter table public.flood_reports
      add constraint flood_reports_evidence_status_check
      check (evidence_status in ('reported', 'corroborated', 'verified', 'resolved', 'rejected'));
  end if;
end $$;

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

-- Phase 4: Persistent Incident Triage Workflow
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

-- Phase 4: Flood Memory & Evaluation History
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
  prediction_snapshot_id text,
  incident_id text,
  ward text not null,
  location_name text not null,
  predicted_risk_score double precision not null,
  predicted_flood boolean not null,
  actual_flood_occurred boolean not null,
  outcome_source text not null default 'operator_outcome',
  is_simulated boolean not null default false,
  recorded_at timestamptz not null default now()
);

-- Private operator/audit table (never readable by anon keys)
create table if not exists public.operator_audit_log (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  target_id text,
  operator_role text not null default 'civic_operator',
  notes text default '',
  created_at timestamptz not null default now()
);

-- Hardened RLS across all tables
alter table public.flood_reports enable row level security;
alter table public.simulated_sensor_readings enable row level security;
alter table public.incidents enable row level security;
alter table public.prediction_snapshots enable row level security;
alter table public.flood_archive_events enable row level security;
alter table public.incident_outcomes enable row level security;
alter table public.operator_audit_log enable row level security;

drop policy if exists "Public read active flood reports" on public.flood_reports;
create policy "Public read active flood reports"
  on public.flood_reports for select
  to anon, authenticated
  using (expires_at > now() and evidence_status <> 'rejected');

drop policy if exists "Public read active simulated sensors" on public.simulated_sensor_readings;
create policy "Public read active simulated sensors"
  on public.simulated_sensor_readings for select
  to anon, authenticated
  using (expires_at > now() and is_simulated = true);

drop policy if exists "Public read flood archive" on public.flood_archive_events;
create policy "Public read flood archive"
  on public.flood_archive_events for select
  to anon, authenticated
  using (true);

revoke insert, update, delete on public.flood_reports from anon, authenticated;
revoke insert, update, delete on public.simulated_sensor_readings from anon, authenticated;
revoke all on public.incidents from anon, authenticated;
revoke all on public.prediction_snapshots from anon, authenticated;
revoke insert, update, delete on public.flood_archive_events from anon, authenticated;
revoke all on public.incident_outcomes from anon, authenticated;
revoke all on public.operator_audit_log from anon, authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'flood_reports'
  ) then
    alter publication supabase_realtime add table public.flood_reports;
  end if;
end $$;
