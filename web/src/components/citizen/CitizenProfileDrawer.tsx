'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, LogOut, MapPin, ShieldCheck, User, X } from 'lucide-react';
import type { SubmittedReportRecord } from '@/lib/citizenStorage';
import { MotionButton } from '@/components/ui/Button';

export interface CitizenProfileState {
  displayName: string;
  email: string;
  homeWard: string;
  defaultVehicle: 'pedestrian' | 'two_wheeler' | 'sedan' | 'suv';
}

const STORAGE_KEY = 'fg_citizen_profile';

const WARDS = [
  'F/S Dadar / Hindmata',
  'G/S Worli / Haji Ali',
  'K/W Andheri West',
  'F/N Sion / Matunga',
  'H/W Bandra / Khar',
  'L Kurla',
  'P/N Malad',
  'A Colaba / Fort',
];

export function loadCitizenProfile(email?: string | null): CitizenProfileState {
  const fallbackName = email ? email.split('@')[0] : 'Mumbai Commuter';
  const fallback: CitizenProfileState = {
    displayName: fallbackName,
    email: email || '',
    homeWard: WARDS[0],
    defaultVehicle: 'sedan',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CitizenProfileState>;
    return {
      displayName: parsed.displayName || fallbackName,
      email: email || parsed.email || '',
      homeWard: parsed.homeWard || WARDS[0],
      defaultVehicle: parsed.defaultVehicle || 'sedan',
    };
  } catch {
    return fallback;
  }
}

export function saveCitizenProfile(profile: CitizenProfileState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

export function CitizenProfileDrawer({
  open,
  onClose,
  email,
  submittedHistory,
  watchedWardsCount,
  onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  email?: string | null;
  submittedHistory: SubmittedReportRecord[];
  watchedWardsCount: number;
  onSignOut: () => Promise<void> | void;
}) {
  const [profile, setProfile] = useState<CitizenProfileState>(() => loadCitizenProfile(email));
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    setProfile(loadCitizenProfile(email));
  }, [email]);

  const initials = (profile.displayName || 'MC')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  const corroboratedCount = submittedHistory.filter(
    (r) => r.evidenceStatus === 'corroborated' || r.evidenceStatus === 'verified'
  ).length;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="relative z-10 w-full max-w-md h-full bg-[var(--fg-surface)] border-l border-[var(--fg-border)] shadow-2xl flex flex-col justify-between overflow-y-auto"
          >
            <div className="p-5 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#0C2D48] to-[#0D9488] text-white font-bold flex items-center justify-center text-sm">
                    {initials || <User className="w-5 h-5" />}
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[var(--fg-ink)]">
                      {profile.displayName}
                    </div>
                    <div className="text-[11px] text-[var(--fg-muted)]">{profile.email || 'Citizen Session'}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close profile drawer"
                  className="min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center text-[var(--fg-muted)] hover:bg-[var(--fg-subtle)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Citizen Impact Stats */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[var(--fg-subtle)]/70 p-2.5">
                  <div className="font-mono text-lg font-bold text-[var(--fg-ink)]">
                    {submittedHistory.length}
                  </div>
                  <div className="text-[10px] text-[var(--fg-muted)]">Reports</div>
                </div>
                <div className="rounded-xl bg-[var(--fg-subtle)]/70 p-2.5">
                  <div className="font-mono text-lg font-bold text-[#059669]">
                    {corroboratedCount}
                  </div>
                  <div className="text-[10px] text-[var(--fg-muted)]">Corroborated</div>
                </div>
                <div className="rounded-xl bg-[var(--fg-subtle)]/70 p-2.5">
                  <div className="font-mono text-lg font-bold text-[#0D9488]">
                    {watchedWardsCount}
                  </div>
                  <div className="text-[10px] text-[var(--fg-muted)]">Watched Wards</div>
                </div>
              </div>

              {/* Identity & Preferences */}
              <div className="space-y-3 rounded-2xl border border-[var(--fg-border)] p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                  Citizen Profile
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={profile.displayName}
                    onChange={(e) => setProfile((p) => ({ ...p, displayName: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 text-xs text-[var(--fg-ink)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                    Home Mumbai Ward
                  </label>
                  <select
                    value={profile.homeWard}
                    onChange={(e) => setProfile((p) => ({ ...p, homeWard: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 text-xs text-[var(--fg-ink)]"
                  >
                    {WARDS.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                    Default Vehicle Profile
                  </label>
                  <select
                    value={profile.defaultVehicle}
                    onChange={(e) =>
                      setProfile((p) => ({
                        ...p,
                        defaultVehicle: e.target.value as CitizenProfileState['defaultVehicle'],
                      }))
                    }
                    className="w-full min-h-[40px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 text-xs text-[var(--fg-ink)]"
                  >
                    <option value="pedestrian">Pedestrian</option>
                    <option value="two_wheeler">2-Wheeler</option>
                    <option value="sedan">Car / Sedan</option>
                    <option value="suv">SUV</option>
                  </select>
                </div>
                <MotionButton
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    saveCitizenProfile(profile);
                    setSavedToast(true);
                    setTimeout(() => setSavedToast(false), 2000);
                  }}
                  className="w-full"
                >
                  {savedToast ? 'Profile Saved' : 'Save Profile'}
                </MotionButton>
              </div>

              {/* My Submitted Reports Timeline */}
              <div className="space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                  My Submitted Reports ({submittedHistory.length})
                </div>
                {submittedHistory.length === 0 ? (
                  <p className="text-xs text-[var(--fg-muted)] rounded-xl bg-[var(--fg-subtle)]/50 p-3">
                    No reports submitted from this browser yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {submittedHistory.slice(0, 6).map((rep) => (
                      <div
                        key={rep.clientReportId}
                        className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--fg-ink)] truncate inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-[#0D9488]" />
                            {rep.locationName}
                          </span>
                          <span className="rounded-full bg-teal-500/10 px-2 py-0.5 text-[10px] font-semibold text-[#0D9488] capitalize">
                            {rep.evidenceStatus || (rep.synced ? 'reported' : 'queued')}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[var(--fg-muted)]">
                          {rep.reportedDepthCm != null ? `~${rep.reportedDepthCm} cm` : 'Depth Unknown'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-5 border-t border-[var(--fg-border)] space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
                <span>Supabase Citizen Session Active</span>
              </div>
              <MotionButton
                type="button"
                variant="secondary"
                onClick={() => void onSignOut()}
                leftIcon={<LogOut className="w-4 h-4" />}
                className="w-full"
              >
                Sign Out
              </MotionButton>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
