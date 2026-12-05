'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardList, HeartHandshake, MapPin, ShieldCheck, Users } from 'lucide-react';
import VolunteerRegistration from '@/components/VolunteerRegistration';
import {
  addAidRequest,
  ASSISTANCE_NEEDS,
  COMMUNITY_WARDS,
  loadCommunityAidState,
  markCommunityAidQueueSynced,
  subscribeToCommunityAid,
  updateAidRequest,
  type AidRequest,
  type CommunityAidState,
} from '@/lib/communityAidStorage';

const SEVERITIES = [
  'Ankle-Deep',
  'Knee-Deep',
  'Waist-Deep / Fast Current',
  'Trapped Indoors / Ground Floor',
] as const;

const RELIEF_HUBS: Record<(typeof COMMUNITY_WARDS)[number], string[]> = {
  'K/West (Andheri W)': ['Andheri Sports Complex relief desk', 'Cooper Hospital staging point'],
  'H/West (Bandra W)': ['Bandra Reclamation community shelter', 'Bandra Station east relief desk'],
  'F/North (Matunga/Sion)': ['Sion Hospital community desk', 'Matunga Labour Camp relief point'],
  'L Ward (Kurla)': ['Kurla Bhabha Hospital relief desk', 'Kalina civic school shelter'],
  'M/East (Govandi/Mankhurd)': ['Deonar municipal school shelter', 'Govandi station community desk'],
  'G/South (Worli/Prabhadevi)': ['Worli BDD Chawl community hall', 'Prabhadevi civic relief desk'],
};

const STATUS_STEPS: AidRequest['status'][] = [
  'Logged',
  'Under Operator Review',
  'Volunteer / Relief Coordinated',
  'Safe / Resolved',
];

const inputClass =
  'w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 py-2.5 text-sm text-[var(--fg-ink)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-[#0D9488]/15';
const cardClass = 'civic-card rounded-2xl p-4 sm:p-5';

function statusStyle(status: AidRequest['status']): string {
  if (status === 'Safe / Resolved') {
    return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  if (status === 'Volunteer / Relief Coordinated') {
    return 'border-teal-500/25 bg-teal-500/10 text-teal-800 dark:text-teal-300';
  }
  if (status === 'Under Operator Review') {
    return 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300';
  }
  return 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300';
}

export default function CommunityAidHub({
  offlineMode,
  apiConnected,
  children,
}: {
  offlineMode: boolean;
  apiConnected: boolean;
  children?: React.ReactNode;
}) {
  const [activeView, setActiveView] = useState<'request' | 'volunteer'>('request');
  const [state, setState] = useState<CommunityAidState>(() => loadCommunityAidState());
  const [ward, setWard] = useState<(typeof COMMUNITY_WARDS)[number]>(COMMUNITY_WARDS[0]);
  const [landmark, setLandmark] = useState('');
  const [severity, setSeverity] = useState<(typeof SEVERITIES)[number]>(SEVERITIES[0]);
  const [needs, setNeeds] = useState<string[]>([]);
  const [people, setPeople] = useState(1);
  const [medicalNotes, setMedicalNotes] = useState('');
  const [callbackNote, setCallbackNote] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [justSubmitted, setJustSubmitted] = useState<string | null>(null);

  const isOffline = offlineMode || !apiConnected || (typeof navigator !== 'undefined' && !navigator.onLine);
  const activeRequests = state.requests.filter((item) => item.ward === ward && item.status !== 'Safe / Resolved');
  const verifiedOnCall = state.volunteers.filter(
    (item) => item.ward === ward && item.verification === 'Verified' && item.availability === 'On-Call Now' && item.deployment === 'Available'
  ).length;
  const queuedItem = useMemo(
    () => [...state.requests, ...state.volunteers].find((item) => item.syncStatus === 'queued'),
    [state]
  );

  useEffect(() => {
    setState(loadCommunityAidState());
    const unsubscribe = subscribeToCommunityAid(setState);
    const onOnline = () => {
      if (!offlineMode && apiConnected) markCommunityAidQueueSynced();
    };
    window.addEventListener('online', onOnline);
    return () => {
      unsubscribe();
      window.removeEventListener('online', onOnline);
    };
  }, [apiConnected, offlineMode]);

  function toggleNeed(need: string) {
    setNeeds((current) => current.includes(need) ? current.filter((item) => item !== need) : [...current, need]);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setJustSubmitted(null);
    if (!landmark.trim()) {
      setSubmitError('Add a nearby landmark or cross-street so responders can locate you.');
      return;
    }
    if (needs.length === 0) {
      setSubmitError('Select at least one immediate need.');
      return;
    }
    try {
      const request = addAidRequest(
        {
          ward,
          landmark: landmark.trim(),
          severity,
          needs,
          people,
          medicalNotes: medicalNotes.trim(),
          callbackNote: callbackNote.trim(),
        },
        isOffline
      );
      setJustSubmitted(request.id);
      setLandmark('');
      setNeeds([]);
      setMedicalNotes('');
      setCallbackNote('');
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Unable to save this assistance request.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0D9488]">Community Aid & Volunteer Hub</div>
          <h1 className="mt-1 font-heading text-2xl font-bold tracking-tight text-[var(--fg-ink)]">Help is coordinated ward by ward</h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">Request practical support or register to assist through authorised Emergency Operations reviewers.</p>
        </div>
        <div
          role="status"
          className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
            isOffline
              ? 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300'
              : 'border-teal-500/25 bg-teal-500/10 text-teal-800 dark:text-teal-300'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${isOffline ? 'bg-slate-500' : 'bg-teal-600'}`} />
          {isOffline ? `Queued Offline${queuedItem ? ` (${queuedItem.uuid})` : ''}` : 'API Connected'}
        </div>
      </div>

      <div role="tablist" aria-label="Community aid options" className="inline-flex max-w-full rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] p-1">
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'request'}
          onClick={() => setActiveView('request')}
          className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3 sm:px-4 text-xs sm:text-sm font-semibold transition-colors ${
            activeView === 'request' ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm' : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
          }`}
        >
          <HeartHandshake className="h-4 w-4 text-[#0D9488]" />
          Request Assistance / Rescue
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'volunteer'}
          onClick={() => setActiveView('volunteer')}
          className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3 sm:px-4 text-xs sm:text-sm font-semibold transition-colors ${
            activeView === 'volunteer' ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm' : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
          }`}
        >
          <Users className="h-4 w-4 text-[#0D9488]" />
          Register as a Volunteer
        </button>
      </div>

      {activeView === 'request' ? (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <form onSubmit={handleSubmit} className={`${cardClass} space-y-4 lg:col-span-7`}>
            <div className="flex items-start gap-3 border-b border-[var(--fg-border)] pb-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/10 text-[#0D9488]"><ClipboardList className="h-4 w-4" /></span>
              <div>
                <h2 className="text-base font-semibold text-[var(--fg-ink)]">Assistance intake</h2>
                <p className="text-xs text-[var(--fg-muted)]">Share only what operators need to coordinate a safe response.</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">
                Mumbai BMC Ward
                <select value={ward} onChange={(event) => setWard(event.target.value as (typeof COMMUNITY_WARDS)[number])} className={`${inputClass} mt-1.5`}>
                  {COMMUNITY_WARDS.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">
                Landmark / Cross-Street
                <input value={landmark} onChange={(event) => setLandmark(event.target.value)} maxLength={140} required placeholder="e.g. near the station entrance" className={`${inputClass} mt-1.5`} />
              </label>
            </div>
            <label className="block text-xs font-semibold text-[var(--fg-muted)]">
              Waterlogging / Hazard Severity
              <select value={severity} onChange={(event) => setSeverity(event.target.value as (typeof SEVERITIES)[number])} className={`${inputClass} mt-1.5`}>
                {SEVERITIES.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-[var(--fg-muted)]">Immediate need (select all that apply)</legend>
              <div className="flex flex-wrap gap-2">
                {ASSISTANCE_NEEDS.map((need) => {
                  const selected = needs.includes(need);
                  return (
                    <button
                      key={need}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleNeed(need)}
                      className={`rounded-full border px-3 py-2 text-xs font-medium transition-colors ${
                        selected ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-[var(--fg-border)] bg-[var(--fg-canvas)] text-[var(--fg-muted)] hover:border-teal-600/40'
                      }`}
                    >
                      {need}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">
                People needing help
                <div className="mt-1.5 flex items-center gap-3">
                  <button type="button" aria-label="Remove one person" onClick={() => setPeople((count) => Math.max(1, count - 1))} className="h-10 w-10 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] text-lg">−</button>
                  <output className="min-w-8 text-center font-mono text-lg font-bold text-[var(--fg-ink)]">{people}</output>
                  <button type="button" aria-label="Add one person" onClick={() => setPeople((count) => Math.min(20, count + 1))} className="h-10 w-10 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] text-lg">+</button>
                </div>
              </label>
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">
                Accessibility / Medical Notes <span className="font-normal">(private to operators)</span>
                <textarea value={medicalNotes} onChange={(event) => setMedicalNotes(event.target.value)} maxLength={500} rows={2} placeholder="Mobility support, medication or other access needs" className={`${inputClass} mt-1.5 resize-y`} />
              </label>
            </div>
            <label className="block text-xs font-semibold text-[var(--fg-muted)]">
              Optional callback / contact note <span className="font-normal">(private to operators)</span>
              <input value={callbackNote} onChange={(event) => setCallbackNote(event.target.value)} maxLength={200} placeholder="Preferred safe way or time to reach you" className={`${inputClass} mt-1.5`} />
            </label>
            {submitError && <p role="alert" className="rounded-xl border border-slate-400/30 bg-slate-500/10 px-3 py-2 text-xs text-[var(--fg-ink)]">{submitError}</p>}
            {justSubmitted && (
              <p role="status" className="rounded-xl border border-teal-600/25 bg-teal-500/10 px-3 py-2 text-xs text-teal-900 dark:text-teal-200">
                Request {justSubmitted} logged. Keep this ticket reference for check-ins.
              </p>
            )}
            <button type="submit" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0C2D48] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#16415D]">
              <HeartHandshake className="h-4 w-4 text-teal-200" /> Submit Assistance Request
            </button>
            <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">For immediate danger, contact local emergency services. This research prototype does not replace official BMC or 108 dispatch.</p>
          </form>

          <aside className="space-y-4 lg:col-span-5">
            <section className={cardClass}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--fg-ink)]">Live request status</h2>
                  <p className="mt-0.5 text-xs text-[var(--fg-muted)]">Ward {ward} • {activeRequests.length} active</p>
                </div>
                <span className="rounded-full border border-teal-600/25 bg-teal-500/10 px-2.5 py-1 text-xs font-semibold text-teal-800 dark:text-teal-300">{verifiedOnCall} verified on-call</span>
              </div>
              {state.requests.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-[var(--fg-border)] p-5 text-center text-xs text-[var(--fg-muted)]">Submitted requests and operator updates will appear here.</div>
              ) : (
                <div className="mt-4 max-h-[460px] space-y-3 overflow-y-auto pr-1 urban-scroll">
                  {state.requests.map((request) => {
                    const step = STATUS_STEPS.indexOf(request.status);
                    return (
                      <article key={request.id} className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-xs font-bold text-[#0D9488]">{request.id}</div>
                            <div className="mt-0.5 text-sm font-semibold text-[var(--fg-ink)]">{request.ward}</div>
                            <div className="mt-0.5 text-xs text-[var(--fg-muted)]">{request.landmark} • {request.people} {request.people === 1 ? 'person' : 'people'}</div>
                          </div>
                          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${statusStyle(request.status)}`}>{request.status}</span>
                        </div>
                        <div className="mt-3 grid grid-cols-4 gap-1" aria-label={`Request progress: ${request.status}`}>
                          {STATUS_STEPS.map((item, index) => (
                            <div key={item} className={`h-1.5 rounded-full ${index <= step ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'}`} />
                          ))}
                        </div>
                        <div className="mt-2 text-[11px] text-[var(--fg-muted)]">{request.severity} • {request.needs.join(', ')}</div>
                        {request.assignedVolunteerName && <div className="mt-2 text-xs text-teal-800 dark:text-teal-300">Coordinated volunteer: <span className="font-semibold">{request.assignedVolunteerName}</span></div>}
                        {request.syncStatus === 'queued' && <div className="mt-2 font-mono text-[10px] text-[var(--fg-muted)]">Queued Offline • UUID {request.uuid} • {new Date(request.createdAt).toLocaleString('en-IN')}</div>}
                        {request.status !== 'Safe / Resolved' && (
                          <button
                            type="button"
                            onClick={() => updateAidRequest(request.id, { status: 'Safe / Resolved' }, 'Citizen marked safe', 'Citizen check-in marked safe')}
                            className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-600/25 bg-teal-500/10 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-500/15 dark:text-teal-300"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Mark Safe / Resolve
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className={cardClass}>
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[#0D9488]" />
                <div>
                  <h2 className="text-base font-semibold text-[var(--fg-ink)]">Nearby relief hubs</h2>
                  <p className="text-xs text-[var(--fg-muted)]">Ward {ward} support capacity</p>
                </div>
              </div>
              <div className="mt-3 space-y-2">
                {RELIEF_HUBS[ward].map((hub) => (
                  <div key={hub} className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 py-2.5">
                    <div className="text-sm font-medium text-[var(--fg-ink)]">{hub}</div>
                    <div className="mt-1 text-[11px] text-[var(--fg-muted)]">Prefer a lower-exposure corridor and follow current BMC / operator guidance.</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-teal-600/20 bg-teal-500/5 px-3 py-2.5 text-xs text-[var(--fg-muted)]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#0D9488]" />
                {verifiedOnCall} verified on-call volunteer{verifiedOnCall === 1 ? '' : 's'} in this ward. Private contact details are not shown here.
              </div>
            </section>
          </aside>
        </div>
      ) : (
        <VolunteerRegistration mode="citizen" theme="light" offlineMode={isOffline} />
      )}

      {children && (
        <details className="civic-card rounded-2xl p-4">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--fg-ink)]">Community waterlogging reports and local observations</summary>
          <div className="mt-4">{children}</div>
        </details>
      )}
    </div>
  );
}
