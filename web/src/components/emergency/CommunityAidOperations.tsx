'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CheckCircle2, ClipboardList, HeartHandshake, ShieldCheck } from 'lucide-react';
import {
  COMMUNITY_WARDS,
  loadCommunityAidState,
  subscribeToCommunityAid,
  updateAidRequest,
  updateCommunityVolunteer,
  type AidRequest,
  type AssistanceStatus,
  type CommunityAidState,
} from '@/lib/communityAidStorage';

const cardClass = 'civic-card rounded-2xl p-4 sm:p-5';
const inputClass = 'rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 py-2 text-sm text-[var(--fg-ink)] outline-none focus:border-[#0D9488]';
const ACTIVE_STATUSES: AssistanceStatus[] = ['Logged', 'Under Operator Review', 'Volunteer / Relief Coordinated'];

export default function CommunityAidOperations() {
  const [state, setState] = useState<CommunityAidState>(() => loadCommunityAidState());
  const [wardFilter, setWardFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const [search, setSearch] = useState('');
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setState(loadCommunityAidState());
    return subscribeToCommunityAid(setState);
  }, []);

  const openCount = state.requests.filter((item) => ACTIVE_STATUSES.includes(item.status)).length;
  const verifiedOnCall = state.volunteers.filter(
    (item) => item.verification === 'Verified' && item.availability === 'On-Call Now' && item.deployment === 'Available'
  ).length;
  const pendingCount = state.volunteers.filter((item) => item.verification === 'Pending Verification').length;
  const coordinatedCount = state.requests.filter(
    (item) => item.status === 'Volunteer / Relief Coordinated' || item.status === 'Safe / Resolved'
  ).length;

  const requests = useMemo(() => {
    const query = search.trim().toLowerCase();
    return state.requests.filter((request) => {
      if (wardFilter !== 'all' && request.ward !== wardFilter) return false;
      if (statusFilter === 'active' && !ACTIVE_STATUSES.includes(request.status)) return false;
      if (statusFilter !== 'active' && statusFilter !== 'all' && request.status !== statusFilter) return false;
      if (!query) return true;
      return [
        request.id,
        request.ward,
        request.landmark,
        request.severity,
        request.status,
        ...request.needs,
      ].join(' ').toLowerCase().includes(query);
    });
  }, [state.requests, wardFilter, statusFilter, search]);

  function assignVolunteer(request: AidRequest) {
    setError(null);
    const volunteer = state.volunteers.find(
      (item) =>
        item.id === assignments[request.id] &&
        item.ward === request.ward &&
        item.verification === 'Verified' &&
        item.availability === 'On-Call Now' &&
        item.deployment === 'Available'
    );
    if (!volunteer) {
      setError('Select a verified on-call volunteer who is available in the request ward.');
      return;
    }
    updateAidRequest(
      request.id,
      {
        status: 'Volunteer / Relief Coordinated',
        assignedVolunteerId: volunteer.id,
        assignedVolunteerName: volunteer.name,
      },
      'Volunteer assigned to assistance request',
      `${volunteer.name} (${volunteer.id}) assigned in ${request.ward}`
    );
    updateCommunityVolunteer(
      volunteer.id,
      { deployment: 'Deployed' },
      'Volunteer deployed',
      `Assigned to ${request.id} • ${new Date().toISOString()}`
    );
    setAssignments((current) => ({ ...current, [request.id]: '' }));
  }

  function markSafe(request: AidRequest) {
    updateAidRequest(request.id, { status: 'Safe / Resolved' }, 'Assistance request marked safe', 'Operator marked request as safe / resolved');
    if (request.assignedVolunteerId) {
      updateCommunityVolunteer(
        request.assignedVolunteerId,
        { deployment: 'Available' },
        'Volunteer released from assignment',
        `Request ${request.id} marked safe`
      );
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0D9488]">Community Aid Operations</div>
        <h1 className="mt-1 font-heading text-2xl font-bold tracking-tight text-[var(--fg-ink)]">Assistance requests & ward volunteer coordination</h1>
        <p className="mt-1 text-sm text-[var(--fg-muted)]">Review citizen-submitted requests, verify registrations, and coordinate only verified on-call ward volunteers.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Open Assistance Requests" value={openCount} icon={<ClipboardList className="h-4 w-4" />} />
        <Metric label="Verified & On-Call" value={verifiedOnCall} icon={<CheckCircle2 className="h-4 w-4" />} accent />
        <Metric label="Pending Verification" value={pendingCount} icon={<ShieldCheck className="h-4 w-4" />} />
        <Metric label="Coordinated / Safe" value={coordinatedCount} icon={<HeartHandshake className="h-4 w-4" />} accent />
      </div>

      {error && <p role="alert" className="rounded-xl border border-slate-400/30 bg-slate-500/10 px-4 py-3 text-sm text-[var(--fg-ink)]">{error}</p>}

      <section className={`${cardClass} space-y-4`}>
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--fg-border)] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--fg-ink)]">Assistance request queue</h2>
            <p className="text-xs text-[var(--fg-muted)]">{requests.length} matching request{requests.length === 1 ? '' : 's'} • private notes visible to operators</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Filter requests by ward" value={wardFilter} onChange={(event) => setWardFilter(event.target.value)} className={inputClass}>
              <option value="all">All wards</option>
              {COMMUNITY_WARDS.map((ward) => <option key={ward}>{ward}</option>)}
            </select>
            <select aria-label="Filter requests by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={inputClass}>
              <option value="active">Open requests</option>
              <option value="all">All statuses</option>
              <option>Logged</option>
              <option>Under Operator Review</option>
              <option>Volunteer / Relief Coordinated</option>
              <option>Safe / Resolved</option>
            </select>
          </div>
        </div>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search ticket, landmark, ward, need, or severity" className={`${inputClass} w-full`} />
        {requests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--fg-border)] bg-[var(--fg-canvas)] p-7 text-center text-sm text-[var(--fg-muted)]">No assistance requests match the current filters.</div>
        ) : (
          <div className="space-y-3">
            {requests.map((request) => {
              const eligibleVolunteers = state.volunteers.filter(
                (item) =>
                  item.ward === request.ward &&
                  item.verification === 'Verified' &&
                  item.availability === 'On-Call Now' &&
                  item.deployment === 'Available'
              );
              return (
                <article key={request.id} className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#0D9488]">{request.id}</span>
                        <StatusBadge status={request.status} />
                        {request.syncStatus === 'queued' && <span className="rounded-full border border-slate-400/30 bg-slate-500/10 px-2 py-1 font-mono text-[10px] text-[var(--fg-muted)]">Queued • {request.uuid}</span>}
                      </div>
                      <div className="mt-1 text-sm font-semibold text-[var(--fg-ink)]">{request.ward} • {request.landmark}</div>
                      <div className="mt-1 text-xs text-[var(--fg-muted)]">{request.severity} • {request.people} {request.people === 1 ? 'person' : 'people'} • {request.needs.join(', ')}</div>
                      <div className="mt-1 text-[11px] text-[var(--fg-muted)]">Logged {new Date(request.createdAt).toLocaleString('en-IN')}</div>
                    </div>
                    {request.status === 'Logged' && (
                      <button type="button" onClick={() => updateAidRequest(request.id, { status: 'Under Operator Review' }, 'Assistance request under review', `Operator review started for ${request.id}`)} className="min-h-9 rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--fg-ink)] hover:border-teal-600/40">
                        Start operator review
                      </button>
                    )}
                  </div>
                  {(request.medicalNotes || request.callbackNote) && (
                    <div className="mt-3 rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3 text-xs text-[var(--fg-muted)]">
                      <div className="font-semibold text-[var(--fg-ink)]">Private operator notes</div>
                      {request.medicalNotes && <p className="mt-1">Accessibility / medical: {request.medicalNotes}</p>}
                      {request.callbackNote && <p className="mt-1">Callback note: {request.callbackNote}</p>}
                    </div>
                  )}
                  {request.status === 'Volunteer / Relief Coordinated' && (
                    <div className="mt-3 rounded-lg border border-teal-600/20 bg-teal-500/5 px-3 py-2 text-xs text-teal-900 dark:text-teal-200">
                      Assigned: <strong>{request.assignedVolunteerName}</strong> {request.assignedVolunteerId ? `(${request.assignedVolunteerId})` : ''}
                    </div>
                  )}
                  {request.status !== 'Volunteer / Relief Coordinated' && request.status !== 'Safe / Resolved' && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Select verified volunteer for ${request.id}`}
                        value={assignments[request.id] || ''}
                        onChange={(event) => setAssignments((current) => ({ ...current, [request.id]: event.target.value }))}
                        className={`${inputClass} min-w-[220px] flex-1`}
                      >
                        <option value="">Select verified on-call volunteer in {request.ward}</option>
                        {eligibleVolunteers.map((volunteer) => <option key={volunteer.id} value={volunteer.id}>{volunteer.name} • {volunteer.skills[0] || 'Volunteer'}</option>)}
                      </select>
                      <button type="button" disabled={eligibleVolunteers.length === 0} onClick={() => assignVolunteer(request)} className="min-h-10 rounded-xl bg-[#0C2D48] px-4 py-2 text-xs font-semibold text-white hover:bg-[#16415D] disabled:cursor-not-allowed disabled:opacity-45">
                        Assign volunteer
                      </button>
                    </div>
                  )}
                  {request.status !== 'Safe / Resolved' && (
                    <button type="button" onClick={() => markSafe(request)} className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-600/25 bg-teal-500/10 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-500/15 dark:text-teal-300">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Mark safe / resolve
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className={`${cardClass} space-y-3`}>
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#0D9488]" />
          <div>
            <h2 className="text-base font-semibold text-[var(--fg-ink)]">Community activity log</h2>
            <p className="text-xs text-[var(--fg-muted)]">Timestamped request, verification, and assignment events.</p>
          </div>
        </div>
        {state.activity.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--fg-border)] p-5 text-center text-xs text-[var(--fg-muted)]">No Community Aid events recorded yet.</div>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto urban-scroll">
            {state.activity.slice(0, 20).map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--fg-ink)]">{entry.action}</div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{entry.entityId} • {entry.notes}</div>
                </div>
                <time className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">{new Date(entry.createdAt).toLocaleString('en-IN')}</time>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value, icon, accent = false }: { label: string; value: number; icon: React.ReactNode; accent?: boolean }) {
  return (
    <div className={`civic-card rounded-xl border-l-4 p-4 ${accent ? 'border-l-[#0D9488]' : 'border-l-[#0C2D48]'}`}>
      <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]"><span>{label}</span><span className={accent ? 'text-[#0D9488]' : 'text-[var(--fg-navy)]'}>{icon}</span></div>
      <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--fg-ink)]">{value}</div>
    </div>
  );
}

function StatusBadge({ status }: { status: AssistanceStatus }) {
  const tone = status === 'Safe / Resolved'
    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    : status === 'Volunteer / Relief Coordinated'
      ? 'border-teal-500/25 bg-teal-500/10 text-teal-800 dark:text-teal-300'
      : 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300';
  return <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${tone}`}>{status}</span>;
}
