'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Phone, Search, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';

export interface Volunteer {
  id: string;
  name: string;
  phone: string;
  ward: string;
  role: string;
  status: 'Available' | 'Deployed';
  registeredAt?: string;
}

interface VolunteerRegistrationProps {
  theme?: 'dark' | 'light';
}

const STORAGE_KEY = 'mumbai_volunteers';

const VOLUNTEER_ROLES = [
  'Water Rescue',
  'First Aid & Triage',
  'Traffic & Barricade Support',
  'Food, Water & Relief',
  'Pump & Drainage Watch',
] as const;

const INITIAL_VOLUNTEERS: Volunteer[] = [
  {
    id: 'VOL-101',
    name: 'Rohan Deshmukh',
    phone: '+91 98201 44110',
    ward: 'F/S — Hindmata / Dadar TT',
    role: 'Water Rescue',
    status: 'Deployed',
  },
  {
    id: 'VOL-102',
    name: 'Ananya Kulkarni',
    phone: '+91 98190 77231',
    ward: 'F/N — Sion / King Circle',
    role: 'First Aid & Triage',
    status: 'Available',
  },
  {
    id: 'VOL-103',
    name: 'Imran Shaikh',
    phone: '+91 98214 63089',
    ward: 'L — Kurla / LBS Marg',
    role: 'Traffic & Barricade Support',
    status: 'Available',
  },
];

export default function VolunteerRegistration({ theme = 'light' }: VolunteerRegistrationProps) {
  const isDark = theme === 'dark';

  const [volunteers, setVolunteers] = useState<Volunteer[]>(INITIAL_VOLUNTEERS);
  const [hydrated, setHydrated] = useState(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [ward, setWard] = useState(
    `${MUMBAI_NEIGHBOURHOODS[1]?.ward ?? 'F/S'} — ${MUMBAI_NEIGHBOURHOODS[1]?.name ?? 'Hindmata'}`
  );
  const [role, setRole] = useState<string>(VOLUNTEER_ROLES[0]);
  const [status, setStatus] = useState<Volunteer['status']>('Available');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Available' | 'Deployed'>('all');
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setVolunteers(parsed);
        }
      }
    } catch {
      setStorageError('Could not load the saved volunteer roster from this browser.');
    } finally {
      setHydrated(true);
    }
  }, []);

  function saveVolunteers(nextVolunteers: Volunteer[]) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextVolunteers));
      setVolunteers(nextVolunteers);
      setStorageError(null);
      return true;
    } catch {
      setStorageError(
        'Could not save this roster update in the browser. Check available storage and try again.'
      );
      return false;
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedName = name.trim();
    const phoneDigits = phone.replace(/\D/g, '');
    const mobileNumber =
      phoneDigits.length === 12 && phoneDigits.startsWith('91')
        ? phoneDigits.slice(2)
        : phoneDigits;

    if (trimmedName.length < 2) {
      setFormError('Enter a full name with at least 2 characters.');
      return;
    }
    if (mobileNumber.length !== 10 || !/^[6-9]\d{9}$/.test(mobileNumber)) {
      setFormError(
        'Enter a valid 10-digit Indian mobile number, optionally with the +91 country code.'
      );
      return;
    }

    const newVolunteer: Volunteer = {
      id: `VOL-${Math.floor(100 + Math.random() * 900)}`,
      name: trimmedName,
      phone: phone.trim(),
      ward,
      role,
      status,
      registeredAt: new Date().toISOString(),
    };

    setFormError(null);
    setIsSubmitting(true);
    await Promise.resolve();
    try {
      if (!saveVolunteers([newVolunteer, ...volunteers])) return;
      setName('');
      setPhone('');
      setStatus('Available');
      setJustAdded(`${newVolunteer.name} (${newVolunteer.id}) — ${newVolunteer.status}`);
    } finally {
      setIsSubmitting(false);
    }
  }

  function toggleStatus(id: string) {
    saveVolunteers(
      volunteers.map((v) =>
        v.id === id ? { ...v, status: v.status === 'Available' ? 'Deployed' : 'Available' } : v
      )
    );
  }

  const wardOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const n of MUMBAI_NEIGHBOURHOODS) {
      const label = `${n.ward} — ${n.name}`;
      if (!seen.has(label)) {
        seen.add(label);
        list.push(label);
      }
    }
    return list;
  }, []);

  const filteredVolunteers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return volunteers.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.ward.toLowerCase().includes(q) ||
        v.role.toLowerCase().includes(q) ||
        v.id.toLowerCase().includes(q)
      );
    });
  }, [volunteers, searchQuery, statusFilter]);

  const availableCount = volunteers.filter((v) => v.status === 'Available').length;
  const deployedCount = volunteers.filter((v) => v.status === 'Deployed').length;

  if (isDark) {
    const darkInputClass =
      'rounded-lg border px-2.5 py-1.5 text-xs outline-none bg-slate-900/80 border-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-teal-400';

    return (
      <div className="pointer-events-auto pt-3 border-t border-slate-800/80 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <UserPlus className="w-3.5 h-3.5 text-teal-400" />
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-75">
              Volunteer Registration
            </span>
          </div>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-300 border border-teal-500/30">
            {volunteers.length} Active
          </span>
        </div>

        <form onSubmit={handleRegister} className="space-y-2">
          <input
            type="text"
            placeholder="Full Name"
            aria-label="Full name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setFormError(null);
            }}
            required
            className={`w-full ${darkInputClass}`}
          />
          <input
            type="tel"
            placeholder="Phone (+91 98XXX XXXXX)"
            aria-label="Contact number"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setFormError(null);
            }}
            required
            className={`w-full ${darkInputClass}`}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <select
              aria-label="Assigned ward or zone"
              value={ward}
              onChange={(e) => setWard(e.target.value)}
              className={darkInputClass}
            >
              {wardOptions.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <select
              aria-label="Support specialty"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className={darkInputClass}
            >
              {VOLUNTEER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              aria-label="Availability status"
              value={status}
              onChange={(e) => setStatus(e.target.value as Volunteer['status'])}
              className={darkInputClass}
            >
              <option value="Available">Available</option>
              <option value="Deployed">Deployed</option>
            </select>
          </div>
          {formError && (
            <p role="alert" className="text-[11px] text-rose-300">
              {formError}
            </p>
          )}
          {storageError && (
            <p role="alert" className="text-[11px] text-rose-300">
              {storageError}
            </p>
          )}
          <button
            type="submit"
            disabled={isSubmitting || !hydrated}
            className="w-full rounded-lg bg-teal-500/90 hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 font-semibold text-xs py-1.5 transition-colors"
          >
            {isSubmitting ? 'Saving Volunteer...' : '+ Register Volunteer'}
          </button>
        </form>

        {justAdded && (
          <p role="status" className="text-[10px] text-teal-300">
            Registered {justAdded}.
          </p>
        )}

        <div className="max-h-32 overflow-y-auto glass-scroll space-y-1 pr-1">
          {volunteers.map((v) => (
            <div
              key={v.id}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs border bg-slate-900/60 border-slate-800/80"
            >
              <div className="min-w-0 pr-2">
                <div className="truncate font-medium">
                  {v.name} <span className="font-mono text-[10px] text-sky-400">({v.id})</span>
                </div>
                <div className="truncate text-[10px] opacity-70">
                  {v.ward} • {v.role} • {v.phone}
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleStatus(v.id)}
                disabled={!hydrated}
                aria-label={`Update ${v.name}'s status (currently ${v.status})`}
                className={`shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded uppercase ${
                  v.status === 'Deployed'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-teal-500/20 text-teal-300'
                }`}
              >
                {v.status}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const lightInputClass =
    'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0C2334] placeholder:text-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:ring-2 focus:ring-[#0D9488]/15 outline-none transition-all';

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-xl border border-[#E2E8F0] border-l-4 border-l-[#0C2334] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#64748B]">
            <span>Registered Roster</span>
            <Users className="w-4 h-4 text-[#0C2334]" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#0C2334]">
            {volunteers.length}
          </div>
          <p className="mt-1 text-xs text-[#64748B]">Local browser operator roster</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] border-l-4 border-l-[#0D9488] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#64748B]">
            <span>Available Standby</span>
            <CheckCircle2 className="w-4 h-4 text-[#0D9488]" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#0C2334]">
            {availableCount}
          </div>
          <p className="mt-1 text-xs text-[#64748B]">Ready for ward staging assignment</p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] border-l-4 border-l-[#D97706] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)]">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#64748B]">
            <span>Currently Deployed</span>
            <ShieldCheck className="w-4 h-4 text-[#D97706]" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#0C2334]">
            {deployedCount}
          </div>
          <p className="mt-1 text-xs text-[#64748B]">Active in Mumbai flood corridors</p>
        </div>
      </div>

      {/* Main Split Workspace: Registration Form + Live Roster */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F0FDFA] text-[#0D9488] border border-[#0D9488]/20">
                <UserPlus className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-[#0C2334]">Register Field Volunteer</h3>
                <p className="text-xs text-[#64748B]">
                  Assign ward coverage and emergency support specialty
                </p>
              </div>
            </div>
          </div>

          {justAdded && (
            <div
              role="status"
              className="rounded-xl border border-[#0D9488]/30 bg-[#F0FDFA] px-3.5 py-2.5 text-xs text-[#0F766E] flex items-center justify-between gap-2"
            >
              <span>
                Registered <strong>{justAdded}</strong> to the local roster.
              </span>
              <button
                type="button"
                onClick={() => setJustAdded(null)}
                className="font-semibold underline hover:no-underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {storageError && (
            <p
              role="alert"
              className="rounded-xl border border-[#E11D48]/35 bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]"
            >
              {storageError}
            </p>
          )}

          <form onSubmit={handleRegister} className="space-y-3.5">
            <div>
              <label
                htmlFor="vol-name"
                className="block text-xs font-semibold text-[#0C2334] mb-1.5"
              >
                Full Name
              </label>
              <input
                id="vol-name"
                type="text"
                placeholder="e.g. Priya Sawant"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError(null);
                }}
                autoComplete="name"
                maxLength={100}
                required
                className={lightInputClass}
              />
            </div>

            <div>
              <label
                htmlFor="vol-phone"
                className="block text-xs font-semibold text-[#0C2334] mb-1.5"
              >
                Contact Number
              </label>
              <input
                id="vol-phone"
                type="tel"
                placeholder="+91 98XXX XXXXX"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setFormError(null);
                }}
                autoComplete="tel"
                maxLength={16}
                required
                className={lightInputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="vol-ward"
                  className="block text-xs font-semibold text-[#0C2334] mb-1.5"
                >
                  Assigned Ward / Zone
                </label>
                <select
                  id="vol-ward"
                  value={ward}
                  onChange={(e) => setWard(e.target.value)}
                  className={lightInputClass}
                >
                  {wardOptions.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="vol-role"
                  className="block text-xs font-semibold text-[#0C2334] mb-1.5"
                >
                  Support Specialty
                </label>
                <select
                  id="vol-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className={lightInputClass}
                >
                  {VOLUNTEER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="vol-status"
                  className="block text-xs font-semibold text-[#0C2334] mb-1.5"
                >
                  Availability Status
                </label>
                <select
                  id="vol-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Volunteer['status'])}
                  className={lightInputClass}
                >
                  <option value="Available">Available</option>
                  <option value="Deployed">Deployed</option>
                </select>
              </div>
            </div>

            {formError && (
              <p
                role="alert"
                className="rounded-xl border border-[#E11D48]/35 bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]"
              >
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || !hydrated}
              className="w-full rounded-xl bg-[#0C2334] hover:bg-[#13354E] disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.99] text-white font-semibold text-sm py-2.5 px-4 transition-all inline-flex items-center justify-center gap-2 shadow-sm min-h-[42px]"
            >
              <UserPlus className="w-4 h-4 text-[#5EEAD4]" />
              <span>{isSubmitting ? 'Saving Volunteer...' : 'Register Volunteer'}</span>
            </button>
          </form>

          <p className="text-[11px] text-[#64748B] leading-relaxed border-t border-[#E2E8F0] pt-3">
            Note: Volunteer entries are stored locally in this operator browser session for quick staging reference and are separate from official BMC / 108 dispatch systems.
          </p>
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div>
              <h3 className="text-base font-semibold text-[#0C2334]">
                Active Volunteer Directory ({filteredVolunteers.length})
              </h3>
              <p className="text-xs text-[#64748B]">
                Click status badge to toggle between Available and Deployed
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {(['all', 'Available', 'Deployed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    statusFilter === st
                      ? 'border-[#0C2334] bg-[#0C2334] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1] hover:bg-white'
                  }`}
                >
                  {st === 'all' ? 'All' : st}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search volunteers by name, ward, ID, or role..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 py-2 text-sm text-[#0C2334] placeholder:text-[#94A3B8] focus:border-[#0D9488] focus:bg-white outline-none transition-colors"
            />
          </div>

          <div className="space-y-2.5 max-h-[460px] overflow-y-auto urban-scroll pr-1">
            {filteredVolunteers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                No volunteers match your current search or status filter.
              </div>
            ) : (
              filteredVolunteers.map((v) => (
                <div
                  key={v.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#CBD5E1] px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-all"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#0C2334]">{v.name}</span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white border border-[#E2E8F0] text-[#0D9488] font-semibold">
                        {v.id}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                      <span>{v.ward}</span>
                      <span className="text-[#CBD5E1]">•</span>
                      <span className="font-medium text-[#0C2334]">{v.role}</span>
                      <span className="text-[#CBD5E1]">•</span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                        <Phone className="w-3 h-3 text-[#64748B]" />
                        {v.phone}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleStatus(v.id)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide transition-colors ${
                      v.status === 'Deployed'
                        ? 'border-[#D97706]/35 bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                        : 'border-[#0D9488]/35 bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1]'
                    }`}
                  >
                    {v.status}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
