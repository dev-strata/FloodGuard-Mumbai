'use client';

import React, { useState } from 'react';
import { Bell, CheckCircle2, LifeBuoy, PhoneCall, ShieldCheck, UserPlus } from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  TelemetryCondition,
} from '@shared/types';
import {
  registerRescueVolunteer,
  submitCitizenSos,
  type RescueSosItem,
  type RescueStateResponse,
} from '@/lib/api';
import type { CitizenPreferences } from '@/lib/citizenStorage';
import { SlidingTabPill } from '@/components/ui/MotionPrimitives';
import CitizenAlertsTab from '@/components/citizen/CitizenAlertsTab';
import CitizenHelpTab from '@/components/citizen/CitizenHelpTab';

const IMMEDIATE_NEED_OPTIONS = [
  'Evacuation / Water Rescue',
  'Medical / First Aid',
  'Safe Shelter Access',
  'Food / Drinking Water',
  'Senior / Mobility Assistance',
] as const;

const SEVERITY_OPTIONS = [
  'Ankle-Deep',
  'Knee-Deep',
  'Waist-Deep / Trapped',
  'Stranded Vehicle',
] as const;

interface CitizenSafetyTabProps {
  telemetry: TelemetryCondition | null;
  hotspots: HotspotStatus[];
  publicIncidents: PublicIncidentSummary[];
  reports: CitizenFloodReport[];
  isolation: MedicalIsolationResponse | null;
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
  onSelectReport?: (reportId: string) => void;
  rescueState?: RescueStateResponse | null;
  mySosId?: string | null;
  onSosCreated?: (sosId: string, sosRecord?: RescueSosItem) => void;
  onRefreshRescue?: () => Promise<void> | void;
  selectedArea?: { id: string; name: string; ward: string; lat: number; lng: number };
  userLocation?: { lat: number; lng: number } | null;
}

export default function CitizenSafetyTab({
  telemetry,
  hotspots,
  publicIncidents,
  reports,
  isolation,
  prefs,
  onUpdatePrefs,
  rescueState,
  mySosId,
  onSosCreated,
  onRefreshRescue,
  selectedArea,
  userLocation,
}: CitizenSafetyTabProps) {
  const [subTab, setSubTab] = useState<'assistance' | 'volunteer' | 'helplines'>('assistance');
  const [helpView, setHelpView] = useState<'helplines' | 'alerts'>('helplines');

  // Assistance Intake form state
  const [citizenName, setCitizenName] = useState('');
  const [ward, setWard] = useState(selectedArea?.ward || 'F/S');
  const [landmark, setLandmark] = useState('');
  const [hazardSeverity, setHazardSeverity] = useState<string>('Knee-Deep');
  const [immediateNeeds, setImmediateNeeds] = useState<string[]>(['Evacuation / Water Rescue']);
  const [peopleCount, setPeopleCount] = useState(1);
  const [needsMedical, setNeedsMedical] = useState(false);
  const [note, setNote] = useState('');
  const [callbackNote, setCallbackNote] = useState('');
  const [submittingSos, setSubmittingSos] = useState(false);
  const [sosMsg, setSosMsg] = useState<string | null>(null);

  // Volunteer Registration state
  const [volName, setVolName] = useState('');
  const [volWard, setVolWard] = useState(selectedArea?.ward || 'F/S');
  const [volSpecialty, setVolSpecialty] = useState('Water Rescue & Boat');
  const [volPhone, setVolPhone] = useState('');
  const [volBusy, setVolBusy] = useState(false);
  const [volSuccess, setVolSuccess] = useState<string | null>(null);

  const toggleNeed = (item: string) => {
    setImmediateNeeds((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]
    );
  };

  const mySos =
    (mySosId && rescueState?.sosRequests.find((s) => s.id === mySosId)) || null;

  const wardOnCallVolunteers = (rescueState?.volunteers ?? []).filter(
    (v) => v.status === 'AVAILABLE'
  );

  const statusSteps = [
    { key: 'STRANDED', label: 'Request Sent' },
    { key: 'VOLUNTEER_DISPATCHED', label: 'Unit Dispatched / Assigned' },
    { key: 'EN_ROUTE', label: 'Rescue En Route' },
    { key: 'RESCUED_SAFE', label: 'Rescued & Safe' },
  ];
  const activeIdx = mySos
    ? Math.max(0, statusSteps.findIndex((s) => s.key === mySos.status))
    : -1;

  return (
    <div className="space-y-5 animate-fade-up">
      {/* 3-Way Cobalt/Navy Segmented Bar */}
      <div className="relative grid grid-cols-3 w-full rounded-2xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)]">
        {[
          { id: 'assistance', label: 'Request Assistance', icon: <LifeBuoy className="w-3.5 h-3.5 shrink-0" /> },
          { id: 'volunteer', label: 'Register Volunteer', icon: <UserPlus className="w-3.5 h-3.5 shrink-0" /> },
          { id: 'helplines', label: 'Helplines & Hospitals', icon: <PhoneCall className="w-3.5 h-3.5 shrink-0" /> },
        ].map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`relative z-10 min-h-[44px] px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                active ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-[var(--fg-muted)]'
              }`}
            >
              {active && <SlidingTabPill layoutId="safety-subtab-pill" />}
              <span className="hidden sm:inline-flex">{tab.icon}</span>
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {subTab === 'assistance' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Assistance Intake Card */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!citizenName.trim()) return;
              setSubmittingSos(true);
              setSosMsg(null);
              try {
                const areaMatch = MUMBAI_NEIGHBOURHOODS.find((n) => n.ward === ward) || selectedArea;
                const res = await submitCitizenSos({
                  citizenName: citizenName.trim(),
                  ward,
                  lat: userLocation?.lat ?? areaMatch?.lat ?? 19.0178,
                  lng: userLocation?.lng ?? areaMatch?.lng ?? 72.8432,
                  peopleCount,
                  waterDepthCm: hazardSeverity.includes('Waist') ? 75 : hazardSeverity.includes('Knee') ? 45 : 20,
                  needsMedical: needsMedical || immediateNeeds.includes('Medical / First Aid'),
                  note: note.trim(),
                  landmark: landmark.trim(),
                  hazardSeverity,
                  immediateNeeds,
                  callbackNote: callbackNote.trim(),
                });
                onSosCreated?.(res.sos.id, res.sos);
                await onRefreshRescue?.();
                setSosMsg(`SOS Reference #${res.sos.id} logged with Emergency Tactical Dispatch.`);
              } catch {
                setSosMsg('Could not submit request. Please retry or call BMC 1916.');
              } finally {
                setSubmittingSos(false);
              }
            }}
            className="lg:col-span-7 rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4 shadow-sm text-xs"
          >
            <div>
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                Request Ward Rescue Assistance
              </h2>
              <p className="text-[11px] text-[var(--fg-secondary)]">
                Private personal ticket routed strictly to Emergency Tactical Dispatch (hidden from public citizens).
              </p>
            </div>

            {sosMsg && (
              <div className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 px-3 py-2 font-semibold text-[#2563EB] dark:text-[#93C5FD]">
                {sosMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Your Name</label>
                <input
                  type="text"
                  required
                  value={citizenName}
                  onChange={(e) => setCitizenName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Mumbai BMC Ward</label>
                <select
                  value={ward}
                  onChange={(e) => setWard(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 font-semibold"
                >
                  {Array.from(new Set(MUMBAI_NEIGHBOURHOODS.map((n) => n.ward))).map((w) => (
                    <option key={w} value={w}>
                      Ward {w}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Landmark / Cross-Street</label>
                <input
                  type="text"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="e.g. Near Hindmata Flyover"
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Waterlogging / Hazard Severity</label>
                <select
                  value={hazardSeverity}
                  onChange={(e) => setHazardSeverity(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 font-semibold"
                >
                  {SEVERITY_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold">Immediate Needs (Select all that apply)</label>
              <div className="flex flex-wrap gap-1.5">
                {IMMEDIATE_NEED_OPTIONS.map((item) => {
                  const selected = immediateNeeds.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleNeed(item)}
                      className={`min-h-[34px] rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                        selected
                          ? 'border-[#2563EB] bg-[#2563EB] text-white'
                          : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)]'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <label className="block font-semibold mb-1">People Needing Help</label>
                <div className="inline-flex items-center rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]">
                  <button
                    type="button"
                    onClick={() => setPeopleCount((c) => Math.max(1, c - 1))}
                    className="min-h-[38px] min-w-[38px] font-bold"
                  >
                    −
                  </button>
                  <span className="px-3 font-mono font-bold">{peopleCount}</span>
                  <button
                    type="button"
                    onClick={() => setPeopleCount((c) => Math.min(50, c + 1))}
                    className="min-h-[38px] min-w-[38px] font-bold"
                  >
                    +
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 font-semibold cursor-pointer min-h-[42px]">
                <input
                  type="checkbox"
                  checked={needsMedical}
                  onChange={(e) => setNeedsMedical(e.target.checked)}
                />
                <span>Accessibility / Elderly / Medical Priority</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Accessibility / Situation Notes</label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Floor, wheelchair, power cut..."
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Optional Callback / Contact Note</label>
                <input
                  type="text"
                  value={callbackNote}
                  onChange={(e) => setCallbackNote(e.target.value)}
                  placeholder="Optional phone or landmark callout"
                  className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingSos}
              className="w-full min-h-[46px] rounded-xl bg-[#E11D48] hover:bg-[#BE123C] text-white font-bold text-xs shadow-md active:scale-[0.98] transition-all disabled:opacity-50"
            >
              {submittingSos ? 'Submitting Request...' : 'Submit Assistance Request'}
            </button>
          </form>

          {/* Live Request Status & Assigned Volunteer Confirmation Card */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4 shadow-sm text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
                  Live Request Status
                </h3>
                <span className="rounded-full bg-[#EFF6FF] dark:bg-[#1E3A8A]/60 px-2.5 py-0.5 text-[10px] font-bold text-[#2563EB] dark:text-[#93C5FD]">
                  {wardOnCallVolunteers.length} On-Call Volunteers
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {statusSteps.map((st, idx) => (
                  <div
                    key={st.key}
                    className={`rounded-xl border px-3 py-2 text-[11px] font-semibold ${
                      activeIdx >= idx
                        ? 'border-[#059669]/40 bg-[#059669]/10 text-[#065F46] dark:text-emerald-200'
                        : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)]'
                    }`}
                  >
                    {idx + 1}. {st.label}
                  </div>
                ))}
              </div>

              {mySos && (
                <div className="rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] dark:bg-[#1E3A8A]/35 p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-[#2563EB] dark:text-[#93C5FD]">
                      SOS Reference #{mySos.id}
                    </span>
                    <span className="rounded-full bg-white/80 dark:bg-slate-900/60 px-2 py-0.5 text-[10px] font-bold uppercase text-[#1E3A8A] dark:text-blue-200">
                      {mySos.status.replaceAll('_', ' ')}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--fg-ink)]">
                    Assigned Relief Hub: <strong>BMC Ward {mySos.ward} Tactical Hub</strong>
                  </div>
                </div>
              )}

              {mySos?.status === 'RESCUED_SAFE' ? (
                <div className="rounded-xl border border-[#059669]/50 bg-[#059669]/15 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[#065F46] dark:text-emerald-200">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Rescue Confirmed Complete — Marked All Safe</span>
                  </div>
                  <div className="text-[11px] text-[#065F46] dark:text-emerald-300">
                    Field unit ({mySos.assignedVolunteerName || 'Emergency Unit'}) marked your ticket safe.
                  </div>
                </div>
              ) : mySos?.assignedVolunteerName ? (
                <div className="rounded-xl border border-[#059669]/40 bg-[#059669]/10 p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-[#065F46] dark:text-emerald-200">
                    <ShieldCheck className="w-4 h-4" />
                    <span>NDRF / Fire Brigade Unit Assigned</span>
                  </div>
                  <div className="font-semibold text-[var(--fg-ink)]">
                    {mySos.assignedVolunteerName}
                    {mySos.assignedVolunteerSpecialty ? ` · ${mySos.assignedVolunteerSpecialty}` : ''}
                  </div>
                  <div className="text-[11px] text-[var(--fg-secondary)]">
                    Status: <strong className="uppercase">{mySos.assignedVolunteerStatus || mySos.status}</strong>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] p-3 text-[11px] text-[var(--fg-secondary)]">
                  {mySos
                    ? `Request #${mySos.id} active for ${mySos.citizenName} (Ward ${mySos.ward}). Waiting for Emergency Tactical Dispatch assignment.`
                    : 'Submit an assistance request on the left to track live dispatch.'}
                </div>
              )}

              <div className="pt-2 border-t border-[var(--fg-border)] space-y-1">
                <div className="font-semibold text-[var(--fg-ink)]">Nearby Relief Hubs (Ward {ward})</div>
                <div className="text-[11px] text-[var(--fg-secondary)]">
                  BMC Ward Control Room · KEM / Sion / Cooper Hospital Triage · Elevated Flyover Shelters
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'volunteer' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!volName.trim()) return;
            setVolBusy(true);
            setVolSuccess(null);
            try {
              await registerRescueVolunteer({
                name: volName.trim(),
                ward: volWard,
                specialty: volSpecialty,
                phone: volPhone.trim(),
              });
              setVolName('');
              setVolPhone('');
              await onRefreshRescue?.();
              setVolSuccess('Registered! You now appear in Civic & Emergency Dispatch.');
            } finally {
              setVolBusy(false);
            }
          }}
          className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4 shadow-sm text-xs max-w-xl"
        >
          <div>
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Register as a Mumbai Flood Volunteer
            </h2>
            <p className="text-[11px] text-[var(--fg-secondary)]">
              Syncs immediately to Civic Operations &amp; Emergency Dispatch rosters.
            </p>
          </div>
          {volSuccess && (
            <div className="rounded-xl border border-[#059669]/40 bg-[#059669]/10 px-3 py-2 font-semibold text-[#065F46] dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{volSuccess}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Full Name</label>
              <input
                type="text"
                required
                value={volName}
                onChange={(e) => setVolName(e.target.value)}
                placeholder="e.g. Rohan Patil"
                className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Home Ward</label>
              <input
                type="text"
                required
                value={volWard}
                onChange={(e) => setVolWard(e.target.value)}
                placeholder="e.g. F/S (Dadar)"
                className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Specialty</label>
              <input
                type="text"
                value={volSpecialty}
                onChange={(e) => setVolSpecialty(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone (Optional)</label>
              <input
                type="tel"
                value={volPhone}
                onChange={(e) => setVolPhone(e.target.value)}
                placeholder="+91-98..."
                className="w-full min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={volBusy}
            className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] hover:bg-[#4F46E5] text-white font-bold transition-colors disabled:opacity-50"
          >
            {volBusy ? 'Registering...' : 'Register Volunteer'}
          </button>
        </form>
      )}

      {subTab === 'helplines' && (
        <div className="space-y-4">
          <div className="inline-flex rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setHelpView('helplines')}
              className={`min-h-[36px] px-3 rounded-lg inline-flex items-center gap-1.5 ${
                helpView === 'helplines' ? 'bg-[var(--fg-surface)] text-[#2563EB] shadow-sm' : 'text-[var(--fg-muted)]'
              }`}
            >
              <PhoneCall className="w-3.5 h-3.5" /> Helplines &amp; Hospitals
            </button>
            <button
              type="button"
              onClick={() => setHelpView('alerts')}
              className={`min-h-[36px] px-3 rounded-lg inline-flex items-center gap-1.5 ${
                helpView === 'alerts' ? 'bg-[var(--fg-surface)] text-[#2563EB] shadow-sm' : 'text-[var(--fg-muted)]'
              }`}
            >
              <Bell className="w-3.5 h-3.5" /> Alerts &amp; Ward Watch
            </button>
          </div>

          {helpView === 'helplines' ? (
            <CitizenHelpTab
              isolation={isolation}
              prefs={prefs}
              onUpdatePrefs={onUpdatePrefs}
            />
          ) : (
            <CitizenAlertsTab
              telemetry={telemetry}
              hotspots={hotspots}
              publicIncidents={publicIncidents}
              reports={reports}
              offlineMode={false}
              submittedHistory={[]}
              prefs={prefs}
              onUpdatePrefs={onUpdatePrefs}
            />
          )}
        </div>
      )}
    </div>
  );
}
