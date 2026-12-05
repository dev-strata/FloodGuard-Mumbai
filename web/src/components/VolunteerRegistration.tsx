'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Phone, Search, ShieldCheck, UserPlus, Users } from 'lucide-react';
import {
  addCommunityVolunteer,
  COMMUNITY_WARDS,
  loadCommunityAidState,
  subscribeToCommunityAid,
  updateCommunityVolunteer,
  VOLUNTEER_AVAILABILITY,
  VOLUNTEER_LANGUAGES,
  VOLUNTEER_SKILLS,
  type CommunityAidState,
  type CommunityVolunteer,
} from '@/lib/communityAidStorage';

interface VolunteerRegistrationProps {
  mode?: 'citizen' | 'operator';
  theme?: 'dark' | 'light';
  offlineMode?: boolean;
}

const cardClass = 'civic-card rounded-2xl p-4 sm:p-5';
const inputClass =
  'w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 py-2.5 text-sm text-[var(--fg-ink)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[#0D9488] focus:ring-2 focus:ring-[#0D9488]/15';

export default function VolunteerRegistration({
  mode = 'operator',
  theme = 'light',
  offlineMode = false,
}: VolunteerRegistrationProps) {
  const [state, setState] = useState<CommunityAidState>(() => loadCommunityAidState());
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [ward, setWard] = useState<(typeof COMMUNITY_WARDS)[number]>(COMMUNITY_WARDS[0]);
  const [adjacentWards, setAdjacentWards] = useState(false);
  const [skills, setSkills] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [availability, setAvailability] = useState<(typeof VOLUNTEER_AVAILABILITY)[number]>('On-Call Now');
  const [formError, setFormError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [wardFilter, setWardFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState('all');

  const isDark = theme === 'dark';

  useEffect(() => {
    setState(loadCommunityAidState());
    return subscribeToCommunityAid(setState);
  }, []);

  const pendingCount = state.volunteers.filter((item) => item.verification === 'Pending Verification').length;
  const verifiedOnCallCount = state.volunteers.filter(
    (item) => item.verification === 'Verified' && item.availability === 'On-Call Now' && item.deployment === 'Available'
  ).length;
  const displayedVolunteers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return state.volunteers.filter((volunteer) => {
      if (wardFilter !== 'all' && volunteer.ward !== wardFilter) return false;
      if (verificationFilter !== 'all' && volunteer.verification !== verificationFilter) return false;
      if (!query) return true;
      return [volunteer.name, volunteer.id, volunteer.ward, ...volunteer.skills, ...volunteer.languages]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [state.volunteers, search, wardFilter, verificationFilter]);

  function toggleValue(value: string, values: string[], setter: (next: string[]) => void) {
    setter(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function handleRegister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setStorageError(null);
    setJustAdded(null);
    const digits = phone.replace(/\D/g, '');
    const mobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
    if (name.trim().length < 2) {
      setFormError('Enter your full name with at least 2 characters.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setFormError('Enter a valid 10-digit Indian mobile number, optionally with +91.');
      return;
    }
    if (skills.length === 0 || languages.length === 0) {
      setFormError('Select at least one primary skill and spoken language.');
      return;
    }
    try {
      const volunteer = addCommunityVolunteer(
        {
          name: name.trim(),
          phone: phone.trim(),
          ward,
          adjacentWards,
          skills,
          languages,
          availability,
        },
        offlineMode || (typeof navigator !== 'undefined' && !navigator.onLine)
      );
      setName('');
      setPhone('');
      setAdjacentWards(false);
      setSkills([]);
      setLanguages([]);
      setJustAdded(volunteer.id);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Unable to save this registration.');
    }
  }

  if (mode === 'citizen') {
    const publicRoster = state.volunteers.slice(0, 8);
    return (
      <div className={`grid grid-cols-1 items-start gap-5 lg:grid-cols-12 ${isDark ? 'dark' : ''}`}>
        <section className={`${cardClass} space-y-4 lg:col-span-7`}>
          <div className="flex items-start gap-3 border-b border-[var(--fg-border)] pb-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/10 text-[#0D9488]"><UserPlus className="h-4 w-4" /></span>
            <div>
              <h2 className="text-base font-semibold text-[var(--fg-ink)]">Register as a volunteer</h2>
              <p className="text-xs text-[var(--fg-muted)]">Your contact number is visible only to authorised operators.</p>
            </div>
          </div>
          {justAdded && <p role="status" className="rounded-xl border border-teal-600/25 bg-teal-500/10 px-3 py-2 text-xs text-teal-900 dark:text-teal-200">Registration {justAdded} received as Pending Verification.</p>}
          {formError && <p role="alert" className="rounded-xl border border-slate-400/30 bg-slate-500/10 px-3 py-2 text-xs text-[var(--fg-ink)]">{formError}</p>}
          {storageError && <p role="alert" className="rounded-xl border border-slate-400/30 bg-slate-500/10 px-3 py-2 text-xs text-[var(--fg-ink)]">{storageError}</p>}
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">Full Name
                <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={100} required placeholder="e.g. Priya Sawant" className={`${inputClass} mt-1.5`} />
              </label>
              <label className="block text-xs font-semibold text-[var(--fg-muted)]">Contact Number <span className="font-normal">(operator-only)</span>
                <input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" maxLength={16} required placeholder="+91 98XXX XXXXX" className={`${inputClass} mt-1.5`} />
              </label>
            </div>
            <label className="block text-xs font-semibold text-[var(--fg-muted)]">Mumbai BMC Ward
              <select value={ward} onChange={(event) => setWard(event.target.value as (typeof COMMUNITY_WARDS)[number])} className={`${inputClass} mt-1.5`}>
                {COMMUNITY_WARDS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-2 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-3 text-xs font-medium text-[var(--fg-ink)]">
              <input type="checkbox" checked={adjacentWards} onChange={(event) => setAdjacentWards(event.target.checked)} className="h-4 w-4 accent-teal-700" />
              Willing to deploy to adjacent flooded wards
            </label>
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-[var(--fg-muted)]">Primary skills (select all that apply)</legend>
              <div className="flex flex-wrap gap-2">
                {VOLUNTEER_SKILLS.map((skill) => (
                  <button key={skill} type="button" aria-pressed={skills.includes(skill)} onClick={() => toggleValue(skill, skills, setSkills)} className={`rounded-full border px-3 py-2 text-xs font-medium ${skills.includes(skill) ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-[var(--fg-border)] text-[var(--fg-muted)]'}`}>{skill}</button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-[var(--fg-muted)]">Spoken Languages</legend>
              <div className="flex flex-wrap gap-2">
                {VOLUNTEER_LANGUAGES.map((language) => (
                  <button key={language} type="button" aria-pressed={languages.includes(language)} onClick={() => toggleValue(language, languages, setLanguages)} className={`rounded-full border px-3 py-2 text-xs font-medium ${languages.includes(language) ? 'border-teal-600/40 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-[var(--fg-border)] text-[var(--fg-muted)]'}`}>{language}</button>
                ))}
              </div>
            </fieldset>
            <label className="block text-xs font-semibold text-[var(--fg-muted)]">Availability
              <select value={availability} onChange={(event) => setAvailability(event.target.value as (typeof VOLUNTEER_AVAILABILITY)[number])} className={`${inputClass} mt-1.5`}>
                {VOLUNTEER_AVAILABILITY.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <div className="rounded-xl border border-teal-600/20 bg-teal-500/5 px-3.5 py-3 text-xs leading-relaxed text-[var(--fg-muted)]">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-teal-800 dark:text-teal-300"><ShieldCheck className="h-3.5 w-3.5" /> Pending verification guardrail</div>
              Volunteer deployment is coordinated through authorised Emergency Operations reviewers alongside official BMC / 108 protocols. Registration does not confirm deployment.
            </div>
            <button type="submit" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0C2D48] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#16415D]">
              <UserPlus className="h-4 w-4 text-teal-200" /> Submit for Verification
            </button>
          </form>
        </section>

        <aside className={`${cardClass} space-y-4 lg:col-span-5`}>
          <div>
            <h2 className="text-base font-semibold text-[var(--fg-ink)]">Ward volunteer roster</h2>
            <p className="mt-0.5 text-xs text-[var(--fg-muted)]">Public-safe summary • no contact numbers displayed</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] p-3"><div className="text-[11px] text-[var(--fg-muted)]">Registered</div><div className="mt-1 font-mono text-xl font-bold text-[var(--fg-ink)]">{state.volunteers.length}</div></div>
            <div className="rounded-xl border border-teal-600/20 bg-teal-500/5 p-3"><div className="text-[11px] text-[var(--fg-muted)]">Verified & on-call</div><div className="mt-1 font-mono text-xl font-bold text-teal-800 dark:text-teal-300">{verifiedOnCallCount}</div></div>
          </div>
          {publicRoster.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--fg-border)] p-5 text-center text-xs text-[var(--fg-muted)]">Volunteer registrations will appear here after submission.</div>
          ) : (
            <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1 urban-scroll">
              {publicRoster.map((volunteer) => (
                <div key={volunteer.id} className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-[var(--fg-ink)]">{volunteer.name}</div>
                      <div className="mt-0.5 text-xs text-[var(--fg-muted)]">{volunteer.ward}</div>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-semibold ${volunteer.verification === 'Verified' ? 'border-teal-600/25 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300'}`}>{volunteer.verification}</span>
                  </div>
                  <div className="mt-2 text-[11px] text-[var(--fg-muted)]">{volunteer.skills.join(' • ') || 'Skills pending'}</div>
                  <div className="mt-1 text-[11px] text-[var(--fg-muted)]">{volunteer.languages.join(', ')} • {volunteer.availability}</div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className={isDark ? 'dark' : ''}>
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <KpiCard label="Registered Roster" value={state.volunteers.length} icon={<Users className="h-4 w-4" />} />
          <KpiCard label="Verified & On-Call" value={verifiedOnCallCount} icon={<CheckCircle2 className="h-4 w-4" />} accent />
          <KpiCard label="Pending Verification" value={pendingCount} icon={<ShieldCheck className="h-4 w-4" />} />
        </div>
        <section className={`${cardClass} space-y-4`}>
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--fg-border)] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--fg-ink)]">Volunteer review roster</h2>
              <p className="text-xs text-[var(--fg-muted)]">Private contact details are available to authorised operators only.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Filter volunteers by ward" value={wardFilter} onChange={(event) => setWardFilter(event.target.value)} className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-2.5 py-2 text-xs text-[var(--fg-ink)]">
                <option value="all">All wards</option>
                {COMMUNITY_WARDS.map((item) => <option key={item}>{item}</option>)}
              </select>
              <select aria-label="Filter volunteers by verification status" value={verificationFilter} onChange={(event) => setVerificationFilter(event.target.value)} className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-2.5 py-2 text-xs text-[var(--fg-ink)]">
                <option value="all">All verification states</option>
                <option>Pending Verification</option>
                <option>Verified</option>
              </select>
            </div>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--fg-muted)]" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, ward, skill, or ID" className={`${inputClass} pl-9`} />
          </div>
          {displayedVolunteers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--fg-border)] bg-[var(--fg-canvas)] p-6 text-center text-xs text-[var(--fg-muted)]">No volunteer registrations match these filters.</div>
          ) : (
            <div className="space-y-2.5">
              {displayedVolunteers.map((volunteer) => (
                <VolunteerReviewCard
                  key={volunteer.id}
                  volunteer={volunteer}
                  onVerify={() => updateCommunityVolunteer(volunteer.id, { verification: 'Verified' }, 'Volunteer verified', `${volunteer.name} • ${volunteer.ward}`)}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function KpiCard({ label, value, icon, accent = false }: { label: string; value: number; icon: React.ReactNode; accent?: boolean }) {
  return (
    <div className={`civic-card rounded-xl border-l-4 p-4 ${accent ? 'border-l-[#0D9488]' : 'border-l-[#0C2D48]'}`}>
      <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
        <span>{label}</span><span className={accent ? 'text-[#0D9488]' : 'text-[var(--fg-navy)]'}>{icon}</span>
      </div>
      <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--fg-ink)]">{value}</div>
    </div>
  );
}

function VolunteerReviewCard({ volunteer, onVerify }: { volunteer: CommunityVolunteer; onVerify: () => void }) {
  return (
    <article className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-canvas)] px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[var(--fg-ink)]">{volunteer.name}</span>
            <span className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0D9488]">{volunteer.id}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${volunteer.verification === 'Verified' ? 'border-teal-600/25 bg-teal-500/10 text-teal-800 dark:text-teal-300' : 'border-slate-400/30 bg-slate-500/10 text-slate-700 dark:text-slate-300'}`}>{volunteer.verification}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--fg-muted)]">
            <span>{volunteer.ward}</span><span>{volunteer.skills.join(', ')}</span><span>{volunteer.availability}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-[var(--fg-muted)]">
            <span className="inline-flex items-center gap-1 font-mono"><Phone className="h-3 w-3" />{volunteer.phone}</span>
            <span>{volunteer.languages.join(', ')}</span>
            {volunteer.adjacentWards && <span>Adjacent wards: willing</span>}
          </div>
        </div>
        {volunteer.verification === 'Pending Verification' ? (
          <button type="button" onClick={onVerify} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-600/25 bg-teal-500/10 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-500/15 dark:text-teal-300">
            <ShieldCheck className="h-3.5 w-3.5" /> Verify volunteer
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-teal-600/25 bg-teal-500/10 px-2.5 py-1 text-[10px] font-semibold text-teal-800 dark:text-teal-300"><CheckCircle2 className="h-3 w-3" /> Verified</span>
        )}
      </div>
    </article>
  );
}
