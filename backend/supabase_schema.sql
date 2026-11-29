-- FloodGuard Mumbai (PS-03) — Supabase PostGIS + Realtime Schema (Phase 1 Hardened)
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
  verified boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 hours')
);

-- Idempotent Phase 1 migration: strip legacy PII columns & add deduplication/hazard fields
alter table public.flood_reports
  drop column if exists reporter_name,
  drop column if exists contact_number,
  add column if not exists client_report_id text,
  add column if not exists hazard_type text not null default 'waterlogging';

create unique index if not exists idx_flood_reports_client_id
  on public.flood_reports (client_report_id)
  where client_report_id is not null;
create index if not exists idx_flood_reports_geom on public.flood_reports using gist (geom);
create index if not exists idx_flood_reports_expires on public.flood_reports (expires_at desc);

-- Private operator/audit table placeholder (never readable by anon keys)
create table if not exists public.operator_audit_log (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  target_id text,
  operator_role text not null default 'civic_operator',
  notes text default '',
  created_at timestamptz not null default now()
);

-- Hardened RLS:
-- 1. Anon clients may ONLY read active, non-expired, non-PII public reports (for Realtime updates).
-- 2. Direct anon INSERT / UPDATE / DELETE are blocked; FastAPI backend performs validated writes using SUPABASE_SERVICE_ROLE_KEY.
-- 3. Operator/admin tables deny all anon/authenticated access.
alter table public.flood_reports enable row level security;
alter table public.operator_audit_log enable row level security;

drop policy if exists "Public read active flood reports" on public.flood_reports;
create policy "Public read active flood reports"
  on public.flood_reports for select
  to anon, authenticated
  using (expires_at > now());

drop policy if exists "Public insert flood report" on public.flood_reports;
drop policy if exists "No direct anon insert on flood_reports" on public.flood_reports;
drop policy if exists "No direct anon update on flood_reports" on public.flood_reports;
drop policy if exists "No direct anon delete on flood_reports" on public.flood_reports;

revoke insert, update, delete on public.flood_reports from anon, authenticated;
revoke all on public.operator_audit_log from anon, authenticated;

-- Enable Realtime broadcasts on flood_reports (safe idempotent check)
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
