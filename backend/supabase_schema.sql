-- FloodGuard Mumbai (PS-03) — Supabase PostGIS + Realtime Schema (Phase 3 Hardened)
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

-- Idempotent Phase 1 + Phase 3 migration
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

-- Software-only simulated IoT sensor readings (strictly tagged is_simulated = true)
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

-- Private operator/audit table (never readable by anon keys)
create table if not exists public.operator_audit_log (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  target_id text,
  operator_role text not null default 'civic_operator',
  notes text default '',
  created_at timestamptz not null default now()
);

-- Hardened RLS
alter table public.flood_reports enable row level security;
alter table public.simulated_sensor_readings enable row level security;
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

drop policy if exists "Public insert flood report" on public.flood_reports;
drop policy if exists "No direct anon insert on flood_reports" on public.flood_reports;
drop policy if exists "No direct anon update on flood_reports" on public.flood_reports;
drop policy if exists "No direct anon delete on flood_reports" on public.flood_reports;

revoke insert, update, delete on public.flood_reports from anon, authenticated;
revoke insert, update, delete on public.simulated_sensor_readings from anon, authenticated;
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
