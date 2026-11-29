-- FloodGuard Mumbai (PS-03) — Supabase PostGIS + Realtime Schema
-- Run in Supabase SQL Editor (100% Free Tier compatible)

create extension if not exists postgis;

create table if not exists public.flood_reports (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null,
  lng double precision not null,
  geom geography(Point, 4326),
  location_name text not null,
  ward text default 'Mumbai',
  reported_depth_cm double precision not null check (reported_depth_cm >= 0 and reported_depth_cm <= 300),
  severity text not null default 'caution',
  description text default '',
  vehicle_stuck boolean not null default false,
  reporter_name text not null default 'Anonymous Citizen',
  contact_number text not null default '',
  photo_url text,
  upvotes integer not null default 1,
  verified boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 hours')
);

-- Safe idempotent migration for existing tables
alter table public.flood_reports
  add column if not exists reporter_name text not null default 'Anonymous Citizen',
  add column if not exists contact_number text not null default '';

create index if not exists idx_flood_reports_geom on public.flood_reports using gist (geom);
create index if not exists idx_flood_reports_expires on public.flood_reports (expires_at desc);

-- Zero-Auth Public Read & Crowdsourced Write Policies
alter table public.flood_reports enable row level security;

drop policy if exists "Public read active flood reports" on public.flood_reports;
create policy "Public read active flood reports"
  on public.flood_reports for select
  using (true);

drop policy if exists "Public insert flood report" on public.flood_reports;
create policy "Public insert flood report"
  on public.flood_reports for insert
  with check (true);

-- Enable Realtime broadcasts on flood_reports
alter publication supabase_realtime add table public.flood_reports;
