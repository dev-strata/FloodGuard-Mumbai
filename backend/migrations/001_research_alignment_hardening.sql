-- FloodGuard Mumbai — Additive & Reversible Migration 001
-- Addresses Audit Findings:
--   1. Separates report operational resolution (operational_status) from evidence verification (evidence_status)
--   2. Revokes raw table SELECT on flood_reports / simulated_sensor_readings / incidents from anon/authenticated
--      and creates sanitised public views excluding operator_notes, status_history, photo_url, and private assignments
--   3. Adds atomic report transition + audit log PL/pgSQL RPC (transition_flood_report_atomic)
--   4. Cleans orphan references safely and adds nullable ON DELETE SET NULL foreign keys on incident_outcomes

-- ---------------------------------------------------------------------------
-- 1. Evidence Status vs Operational Status Separation (Non-destructive)
-- ---------------------------------------------------------------------------
alter table public.flood_reports
  add column if not exists operational_status text not null default 'active';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'flood_reports_operational_status_check'
  ) then
    alter table public.flood_reports
      add constraint flood_reports_operational_status_check
      check (operational_status in ('active', 'resolved'));
  end if;
end $$;

-- Migrate legacy rows where evidence_status = 'resolved': preserve truth without false promotion
update public.flood_reports
set
  operational_status = 'resolved',
  evidence_status = case
    when verified_at is not null or verified = true then 'verified'
    when corroboration_reason is not null and corroboration_reason not ilike '%Simulated Sensor%' then 'corroborated'
    else 'reported'
  end
where evidence_status = 'resolved';

alter table public.flood_reports
  drop constraint if exists flood_reports_evidence_status_check;

alter table public.flood_reports
  add constraint flood_reports_evidence_status_check
  check (evidence_status in ('reported', 'corroborated', 'verified', 'rejected'));

-- ---------------------------------------------------------------------------
-- 2. Sanitised Public Views & Hardened Table/Column RLS
-- ---------------------------------------------------------------------------
revoke select, insert, update, delete on public.flood_reports from anon, authenticated;
revoke select, insert, update, delete on public.simulated_sensor_readings from anon, authenticated;
revoke all on public.incidents from anon, authenticated;
revoke all on public.prediction_snapshots from anon, authenticated;
revoke insert, update, delete on public.flood_archive_events from anon, authenticated;
revoke all on public.incident_outcomes from anon, authenticated;
revoke all on public.operator_audit_log from anon, authenticated;

drop policy if exists "Public read active flood reports" on public.flood_reports;
drop policy if exists "Public read active simulated sensors" on public.simulated_sensor_readings;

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
  expires_at
from public.flood_reports
where expires_at > now()
  and evidence_status <> 'rejected'
  and operational_status = 'active';

create or replace view public.public_simulated_sensors_view
with (security_invoker = false) as
select
  id,
  device_id,
  location_name,
  ward,
  lat,
  lng,
  depth_cm,
  threshold_cm,
  threshold_exceeded,
  is_simulated,
  source,
  created_at,
  expires_at
from public.simulated_sensor_readings
where expires_at > now()
  and is_simulated = true;

create or replace view public.public_incidents_view
with (security_invoker = false) as
select
  id,
  title,
  location_name,
  ward,
  lat,
  lng,
  severity,
  evidence_classification,
  data_freshness,
  status,
  is_simulated,
  updated_at
from public.incidents
where status <> 'rejected';

grant select on public.public_flood_reports_view to anon, authenticated;
grant select on public.public_simulated_sensors_view to anon, authenticated;
grant select on public.public_incidents_view to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Nullable Foreign Keys on incident_outcomes (Retention-Safe ON DELETE SET NULL)
-- ---------------------------------------------------------------------------
update public.incident_outcomes io
set incident_id = null
where io.incident_id is not null
  and not exists (select 1 from public.incidents i where i.id = io.incident_id);

update public.incident_outcomes io
set prediction_snapshot_id = null
where io.prediction_snapshot_id is not null
  and not exists (select 1 from public.prediction_snapshots ps where ps.id = io.prediction_snapshot_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'fk_incident_outcomes_incident') then
    alter table public.incident_outcomes
      add constraint fk_incident_outcomes_incident
      foreign key (incident_id) references public.incidents(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'fk_incident_outcomes_snapshot') then
    alter table public.incident_outcomes
      add constraint fk_incident_outcomes_snapshot
      foreign key (prediction_snapshot_id) references public.prediction_snapshots(id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Atomic Report Transition + Audit Log RPC
-- ---------------------------------------------------------------------------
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
  select * into v_row
  from public.flood_reports
  where id = p_report_id
  for update;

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

  if p_target_evidence_status is not null then
    if v_row.evidence_status = 'rejected' and p_target_evidence_status <> 'rejected' then
      raise exception 'INVALID_TRANSITION_FROM_REJECTED';
    end if;
  end if;

  v_action_label := case
    when p_target_operational_status = 'resolved' then 'operational_resolved'
    else 'evidence_' || v_new_evidence
  end;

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

-- ---------------------------------------------------------------------------
-- Validation Query (Run manually to confirm constraints & views)
-- ---------------------------------------------------------------------------
-- select table_name from information_schema.views where table_schema = 'public' and table_name like 'public_%_view';
-- select conname from pg_constraint where conname in ('flood_reports_operational_status_check', 'fk_incident_outcomes_incident', 'fk_incident_outcomes_snapshot');

-- ---------------------------------------------------------------------------
-- Rollback Reference (If ever needed):
-- drop function if exists public.transition_flood_report_atomic(uuid, text, text, text, text, text);
-- drop view if exists public.public_flood_reports_view, public.public_simulated_sensors_view, public.public_incidents_view;
-- alter table public.incident_outcomes drop constraint if exists fk_incident_outcomes_incident, drop constraint if exists fk_incident_outcomes_snapshot;
-- ---------------------------------------------------------------------------


grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.flood_reports,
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