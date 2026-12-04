-- FloodGuard Mumbai (PS-03) — Migration 006: In-App Notification Centre & Expo Push Delivery
-- Purpose:
--   1. Persistent `notifications` table (idempotent by `event_key`, separated from push delivery).
--   2. Private per-recipient `notification_recipients` inbox (read/unread, read_at, archive).
--   3. Opt-in `notification_preferences` (citizen_device / operator ward & category opt-in; no silent global opt-in).
--   4. Secure `push_device_registrations` (separate `fg_notify_session` client identity; NEVER reuses upvote `fg_device_token`).
--   5. Durable `notification_deliveries` tracking `in_app` + `expo_push` tickets, receipts, invalid tokens & dead letters.
--   6. Optional `flood_reports.creator_notify_hash` column (excluded from public views) so opted-in submitters can receive own-report verification updates.
--
-- Security:
--   - RLS enabled on all new tables with zero policies for `anon` or `authenticated`.
--   - `public`, `anon`, and `authenticated` have zero privileges; only backend `service_role` accesses raw tables/tokens.
--   - `claim_push_delivery_jobs` RPC uses FOR UPDATE SKIP LOCKED and is restricted exclusively to `service_role`.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.claim_push_delivery_jobs(text, integer, integer, integer);
--   DROP TABLE IF EXISTS public.notification_deliveries;
--   DROP TABLE IF EXISTS public.push_device_registrations;
--   DROP TABLE IF EXISTS public.notification_preferences;
--   DROP TABLE IF EXISTS public.notification_recipients;
--   DROP TABLE IF EXISTS public.notifications;
--   ALTER TABLE public.flood_reports DROP COLUMN IF EXISTS creator_notify_hash;

begin;

alter table public.flood_reports
  add column if not exists creator_notify_hash text;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  outbox_event_id uuid references public.automation_outbox(id) on delete set null,
  event_type text not null,
  title text not null,
  message text not null,
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  category text not null
    check (category in ('citizen_report', 'verification', 'road_closure', 'incident', 'weather_alert', 'system')),
  target_workspace text not null default 'all'
    check (target_workspace in ('citizen', 'civic', 'emergency', 'operator', 'all')),
  report_id uuid references public.flood_reports(id) on delete set null,
  incident_id text references public.incidents(id) on delete set null,
  ward text,
  source_verification_status text not null default 'predicted_risk',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists idx_notifications_created_at
  on public.notifications (created_at desc);

create index if not exists idx_notifications_ward_created
  on public.notifications (ward, created_at desc);

create table if not exists public.notification_recipients (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  recipient_type text not null
    check (recipient_type in ('citizen_device', 'operator')),
  recipient_id text not null,
  is_read boolean not null default false,
  read_at timestamptz,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (notification_id, recipient_type, recipient_id)
);

create index if not exists idx_notification_recipients_inbox
  on public.notification_recipients (recipient_type, recipient_id, is_archived, created_at desc);

create index if not exists idx_notification_recipients_unread
  on public.notification_recipients (recipient_type, recipient_id, is_read)
  where is_read = false and is_archived = false;

create table if not exists public.notification_preferences (
  recipient_type text not null
    check (recipient_type in ('citizen_device', 'operator')),
  recipient_id text not null,
  notifications_enabled boolean not null default false,
  push_enabled boolean not null default false,
  subscribed_wards text[] not null default '{}'::text[],
  enabled_categories text[] not null default array['road_closure', 'incident', 'verification', 'weather_alert']::text[],
  updated_at timestamptz not null default now(),
  primary key (recipient_type, recipient_id)
);

create table if not exists public.push_device_registrations (
  id uuid primary key default gen_random_uuid(),
  client_id_hash text not null,
  recipient_type text not null default 'citizen_device'
    check (recipient_type in ('citizen_device', 'operator')),
  recipient_id text not null,
  expo_push_token text not null unique,
  platform text not null check (platform in ('android', 'ios')),
  app_id text not null,
  app_version text,
  token_status text not null default 'active'
    check (token_status in ('active', 'revoked', 'invalid_token')),
  registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_push_at timestamptz,
  revoked_at timestamptz,
  last_error text
);

create index if not exists idx_push_devices_recipient_active
  on public.push_device_registrations (recipient_type, recipient_id, token_status);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  recipient_id text not null,
  device_id uuid references public.push_device_registrations(id) on delete set null,
  channel text not null check (channel in ('in_app', 'expo_push')),
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'processing', 'submitted', 'delivered', 'retry_waiting', 'failed', 'invalid_token', 'dead_letter')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_attempt_at timestamptz,
  next_retry_at timestamptz default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  expo_ticket_id text,
  expo_receipt_id text,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_notification_deliveries_in_app_unique
  on public.notification_deliveries (notification_id, channel, recipient_id)
  where device_id is null;

create unique index if not exists idx_notification_deliveries_device_unique
  on public.notification_deliveries (notification_id, channel, recipient_id, device_id)
  where device_id is not null;

create index if not exists idx_notification_deliveries_due
  on public.notification_deliveries (channel, delivery_status, next_retry_at asc);

create index if not exists idx_notification_deliveries_submitted
  on public.notification_deliveries (channel, delivery_status, created_at asc)
  where delivery_status = 'submitted' and expo_ticket_id is not null;

-- Lock down all notification & push token tables to backend service_role only
alter table public.notifications enable row level security;
alter table public.notification_recipients enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.push_device_registrations enable row level security;
alter table public.notification_deliveries enable row level security;

revoke all privileges on table public.notifications from public, anon, authenticated;
revoke all privileges on table public.notification_recipients from public, anon, authenticated;
revoke all privileges on table public.notification_preferences from public, anon, authenticated;
revoke all privileges on table public.push_device_registrations from public, anon, authenticated;
revoke all privileges on table public.notification_deliveries from public, anon, authenticated;

grant select, insert, update, delete on table public.notifications to service_role;
grant select, insert, update, delete on table public.notification_recipients to service_role;
grant select, insert, update, delete on table public.notification_preferences to service_role;
grant select, insert, update, delete on table public.push_device_registrations to service_role;
grant select, insert, update, delete on table public.notification_deliveries to service_role;

-- Atomic push delivery lease claim RPC
create or replace function public.claim_push_delivery_jobs(
  p_worker_id text,
  p_limit integer default 25,
  p_lease_seconds integer default 120,
  p_max_attempts integer default 5
)
returns setof public.notification_deliveries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_lease_until timestamptz := v_now + make_interval(secs => greatest(10, coalesce(p_lease_seconds, 120)));
  v_lim integer := least(100, greatest(1, coalesce(p_limit, 25)));
  v_max integer := greatest(1, coalesce(p_max_attempts, 5));
begin
  return query
  with eligible as (
    select d.id
    from public.notification_deliveries d
    where d.channel = 'expo_push'
      and (
        (d.delivery_status = 'pending' and (d.next_retry_at is null or d.next_retry_at <= v_now))
        or (d.delivery_status = 'retry_waiting' and d.attempt_count < v_max and d.next_retry_at is not null and d.next_retry_at <= v_now)
        or (d.delivery_status = 'processing' and d.lease_expires_at is not null and d.lease_expires_at <= v_now and d.attempt_count < v_max)
      )
    order by d.created_at asc
    limit v_lim
    for update skip locked
  )
  update public.notification_deliveries tgt
  set
    delivery_status = 'processing',
    lease_owner = left(coalesce(nullif(trim(p_worker_id), ''), 'expo-push-worker'), 120),
    lease_expires_at = v_lease_until,
    last_attempt_at = v_now
  from eligible
  where tgt.id = eligible.id
  returning tgt.*;
end;
$$;

revoke all on function public.claim_push_delivery_jobs(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_push_delivery_jobs(text, integer, integer, integer) to service_role;

commit;
