-- FloodGuard Mumbai (PS-03) — Migration 004: Persistent Weather & Marine Last-Known-Good Snapshots
-- Purpose:
--   Eliminate cold-start/restart reversions to synthetic monsoon fallback values by persisting
--   normalized Open-Meteo Weather & Marine last-known-good snapshots in PostgreSQL.
--
-- Security:
--   - Service-role only (anon and authenticated have zero privileges; RLS enabled with no public policies).
--   - Keyed by `provider_key` ('open_meteo_weather', 'open_meteo_marine') so repeated refreshes upsert
--     O(1) rows cleanly without unbounded table growth or duplicate snapshots on every request.
--   - Zero PII stored.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.weather_snapshots;

begin;

create table if not exists public.weather_snapshots (
  provider_key text primary key
    check (provider_key in ('open_meteo_weather', 'open_meteo_marine')),
  provider_name text not null,
  source_status text not null
    check (source_status in ('live', 'cached', 'stale', 'unavailable', 'invalid_timestamp')),
  data_timestamp timestamptz,
  fetched_at timestamptz not null,
  valid_until timestamptz,
  lat double precision not null,
  lng double precision not null,
  location_scope text not null,
  payload jsonb not null default '{}'::jsonb,
  quality_metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.weather_snapshots enable row level security;

revoke all privileges on table public.weather_snapshots from public, anon, authenticated;
grant select, insert, update on table public.weather_snapshots to service_role;

commit;
