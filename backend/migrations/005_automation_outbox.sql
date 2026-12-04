-- FloodGuard Mumbai (PS-03) — Migration 005: Reliable n8n Automation Outbox
-- Purpose:
--   Provide a durable, idempotent event outbox with atomic worker leases (SKIP LOCKED),
--   bounded retries, terminal dead-letter state, and PostgreSQL AFTER triggers so core
--   report/incident commits and outbox event writes succeed atomically in one transaction.
--   Zero PII stored; external webhook calls never block core citizen or operator transactions.
--
-- Security:
--   - Service-role only (anon and authenticated have zero privileges; RLS enabled).
--   - `claim_automation_outbox_events` restricted exclusively to `service_role`.
--   - Idempotency guaranteed via UNIQUE `event_key`.
--
-- Rollback:
--   DROP TRIGGER IF EXISTS trg_flood_reports_outbox ON public.flood_reports;
--   DROP TRIGGER IF EXISTS trg_flood_incidents_outbox ON public.incidents;
--   DROP FUNCTION IF EXISTS public.fn_enqueue_report_outbox();
--   DROP FUNCTION IF EXISTS public.fn_enqueue_incident_outbox();
--   DROP FUNCTION IF EXISTS public.claim_automation_outbox_events(text, integer, integer, integer);
--   DROP TABLE IF EXISTS public.automation_outbox;

begin;

create table if not exists public.automation_outbox (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null,
  entity_id text,
  payload jsonb not null default '{}'::jsonb,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'processing', 'retry_waiting', 'delivered', 'dead_letter')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  last_attempt_at timestamptz,
  next_retry_at timestamptz default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_automation_outbox_status_retry
  on public.automation_outbox (delivery_status, next_retry_at asc);

create index if not exists idx_automation_outbox_lease_exp
  on public.automation_outbox (delivery_status, lease_expires_at asc);

alter table public.automation_outbox enable row level security;

revoke all privileges on table public.automation_outbox from public, anon, authenticated;
grant select, insert, update on table public.automation_outbox to service_role;

-- Atomic multi-worker claim/lease RPC using FOR UPDATE SKIP LOCKED + expired lease recovery
create or replace function public.claim_automation_outbox_events(
  p_worker_id text,
  p_limit integer default 20,
  p_lease_seconds integer default 60,
  p_max_attempts integer default 5
)
returns setof public.automation_outbox
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_lease_until timestamptz := v_now + make_interval(secs => greatest(5, coalesce(p_lease_seconds, 60)));
  v_lim integer := least(200, greatest(1, coalesce(p_limit, 20)));
  v_max integer := greatest(1, coalesce(p_max_attempts, 5));
begin
  return query
  with eligible as (
    select o.id
    from public.automation_outbox o
    where (
      (o.delivery_status = 'pending' and (o.next_retry_at is null or o.next_retry_at <= v_now))
      or (o.delivery_status = 'retry_waiting' and o.attempts < v_max and o.next_retry_at is not null and o.next_retry_at <= v_now)
      or (o.delivery_status = 'processing' and o.lease_expires_at is not null and o.lease_expires_at <= v_now and o.attempts < v_max)
    )
    order by o.created_at asc
    limit v_lim
    for update skip locked
  )
  update public.automation_outbox tgt
  set
    delivery_status = 'processing',
    lease_owner = left(coalesce(nullif(trim(p_worker_id), ''), 'worker'), 120),
    lease_expires_at = v_lease_until,
    last_attempt_at = v_now
  from eligible
  where tgt.id = eligible.id
  returning tgt.*;
end;
$$;

revoke all on function public.claim_automation_outbox_events(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_automation_outbox_events(text, integer, integer, integer) to service_role;

-- Transactional outbox triggers (same DB transaction as core report / incident commits)
create or replace function public.fn_enqueue_report_outbox()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ev_type text;
  v_target text;
begin
  if (tg_op = 'INSERT') then
    insert into public.automation_outbox (event_key, event_type, entity_id, payload)
    values (
      'report.created:' || new.id::text,
      'report.created',
      new.id::text,
      jsonb_build_object(
        'reportId', new.id::text,
        'ward', new.ward,
        'hazardType', new.hazard_type,
        'severity', new.severity,
        'evidenceStatus', new.evidence_status,
        'createdAt', new.created_at
      )
    )
    on conflict (event_key) do nothing;
    return new;
  end if;

  if (tg_op = 'UPDATE') then
    if coalesce(new.upvotes, 1) >= 3 and coalesce(old.upvotes, 1) < 3 then
      insert into public.automation_outbox (event_key, event_type, entity_id, payload)
      values (
        'report.confirmation_threshold:' || new.id::text,
        'report.confirmation_threshold',
        new.id::text,
        jsonb_build_object(
          'reportId', new.id::text,
          'ward', new.ward,
          'upvotes', new.upvotes,
          'evidenceStatus', new.evidence_status
        )
      )
      on conflict (event_key) do nothing;
    end if;

    if (new.evidence_status is distinct from old.evidence_status) or (new.operational_status is distinct from old.operational_status) then
      if new.evidence_status = 'verified' then
        if new.hazard_type in ('road_closure', 'subway_flood') then
          v_ev_type := 'road_closure.recorded';
        else
          v_ev_type := 'report.verified';
        end if;
      else
        v_ev_type := 'report.transition';
      end if;

      v_target := case when new.operational_status = 'resolved' then 'resolved' else new.evidence_status end;

      insert into public.automation_outbox (event_key, event_type, entity_id, payload)
      values (
        v_ev_type || ':' || new.id::text || ':' || v_target || ':' || new.operational_status,
        v_ev_type,
        new.id::text,
        jsonb_build_object(
          'reportId', new.id::text,
          'ward', new.ward,
          'hazardType', new.hazard_type,
          'evidenceStatus', new.evidence_status,
          'operationalStatus', new.operational_status
        )
      )
      on conflict (event_key) do nothing;
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.fn_enqueue_incident_outbox()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(new.is_simulated, false) then
    return new;
  end if;

  if (tg_op = 'INSERT') then
    insert into public.automation_outbox (event_key, event_type, entity_id, payload)
    values (
      'incident.created:' || new.id::text,
      'incident.created',
      new.id::text,
      jsonb_build_object(
        'incidentId', new.id::text,
        'ward', new.ward,
        'severity', new.severity,
        'status', new.status,
        'evidenceClassification', new.evidence_classification
      )
    )
    on conflict (event_key) do nothing;
    return new;
  end if;

  if (tg_op = 'UPDATE') and new.status = 'resolved' and old.status is distinct from 'resolved' then
    insert into public.automation_outbox (event_key, event_type, entity_id, payload)
    values (
      'incident.resolved:' || new.id::text,
      'incident.resolved',
      new.id::text,
      jsonb_build_object(
        'incidentId', new.id::text,
        'ward', new.ward,
        'status', new.status,
        'resolvedAt', new.resolved_at
      )
    )
    on conflict (event_key) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_flood_reports_outbox on public.flood_reports;
create trigger trg_flood_reports_outbox
  after insert or update on public.flood_reports
  for each row execute function public.fn_enqueue_report_outbox();

drop trigger if exists trg_flood_incidents_outbox on public.incidents;
create trigger trg_flood_incidents_outbox
  after insert or update on public.incidents
  for each row execute function public.fn_enqueue_incident_outbox();

commit;
