'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Droplets,
  Eye,
  EyeOff,
  MapPin,
  Navigation,
  ShieldCheck,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/Button';
import { SlidingTabPill, ThemeToggle } from '@/components/ui/MotionPrimitives';

const MUMBAI_WARDS = [
  'F/S (Dadar / Hindmata / Parel)',
  'F/N (Sion / Matunga / Wadala)',
  'G/S (Worli / Lower Parel)',
  'G/N (Dadar West / Mahim)',
  'K/W (Andheri West / Juhu)',
  'K/E (Andheri East / Marol)',
  'H/W (Bandra / Khar / Santacruz)',
  'A (Colaba / Fort / Marine Lines)',
  'E (Byculla / Mazgaon)',
  'L (Kurla / Saki Naka)',
];

function passwordStrength(pw: string): { label: string; pct: number; color: string } {
  if (!pw) return { label: 'Enter password', pct: 0, color: 'bg-slate-300' };
  let score = 0;
  if (pw.length >= 6) score += 1;
  if (pw.length >= 10) score += 1;
  if (/[A-Z]/.test(pw) && /[0-9]/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { label: 'Weak', pct: 33, color: 'bg-[#DC2626]' };
  if (score <= 2) return { label: 'Fair', pct: 66, color: 'bg-[#D97706]' };
  return { label: 'Strong', pct: 100, color: 'bg-[#059669]' };
}

export function CitizenAuthCard({
  initialMode = 'signin',
  onSuccess,
  onGuestAccess,
  sessionRestoreTimedOut = false,
}: {
  initialMode?: 'signin' | 'signup';
  onSuccess?: () => void;
  onGuestAccess?: () => void;
  sessionRestoreTimedOut?: boolean;
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [ward, setWard] = useState(MUMBAI_WARDS[0]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const strength = passwordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase Auth is not configured in this environment.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signup') {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim() || undefined,
              home_ward: ward,
            },
          },
        });
        if (signUpErr) {
          setError(signUpErr.message);
        } else if (!data.session) {
          setNotice('Check your email to verify your Citizen account, then sign in.');
          setMode('signin');
        } else {
          onSuccess?.();
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
        } else {
          onSuccess?.();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] flex items-center justify-center p-4 md:p-6">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 civic-card rounded-3xl overflow-hidden">
        {/* Left Brand Panel (Desktop) */}
        <div className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-gradient-to-br from-[#0C2D48] via-[#0F3D5E] to-[#0D9488] text-white p-8 relative overflow-hidden">
          <div className="absolute inset-0 opacity-15 pointer-events-none bg-[radial-gradient(circle_at_25%_20%,rgba(255,255,255,0.35),transparent_45%),radial-gradient(circle_at_80%_80%,rgba(20,184,166,0.45),transparent_50%)]" />
          <div className="relative z-10 space-y-5">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-white/15 backdrop-blur-sm flex items-center justify-center">
                <Droplets className="w-5 h-5 text-teal-200" />
              </div>
              <span className="font-heading font-bold text-lg tracking-tight">
                FloodGuard Mumbai
              </span>
            </Link>

            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-teal-100">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Live Mumbai Monsoon Intelligence
            </div>

            <h2 className="font-heading text-2xl font-bold leading-snug">
              Know before you step out. Navigate Mumbai&apos;s monsoon safely.
            </h2>

            <ul className="space-y-3 text-sm text-slate-200 pt-2">
              <li className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                <span>Personalised Ward Alerts for your home &amp; commute corridors</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Navigation className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                <span>Compare Safer Routes tailored to your vehicle clearance</span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                <span>Track Your Waterlogging Reports with anonymous receipts</span>
              </li>
            </ul>
          </div>

          <p className="relative z-10 text-[11px] text-slate-300/80">
            Heuristic Risk Index v2.1 · 1,183 Arterial Nodes · Not an official BMC or 108 system
          </p>
        </div>

        {/* Right Interactive Auth Panel */}
        <div className="lg:col-span-7 p-6 sm:p-8 md:p-10 flex flex-col justify-between">
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3">
              {/* Segmented Sign In / Create Account Switcher */}
              <div className="relative inline-grid grid-cols-2 rounded-2xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)]">
                {(['signin', 'signup'] as const).map((tab) => {
                  const active = mode === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => {
                        setMode(tab);
                        setError(null);
                      }}
                      className={`relative z-10 min-h-[40px] px-4 rounded-xl text-xs font-bold transition-colors ${
                        active ? 'text-[var(--fg-ink)]' : 'text-[var(--fg-muted)]'
                      }`}
                    >
                      {active && <SlidingTabPill layoutId="auth-mode-pill" />}
                      {tab === 'signin' ? 'Sign In' : 'Create Account'}
                    </button>
                  );
                })}
              </div>
              <ThemeToggle />
            </div>

            {mode === 'signup' && (
              <div className="flex items-center justify-between rounded-xl bg-[var(--fg-teal-soft)] px-3.5 py-2 text-xs font-semibold text-[#0D9488]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  25% — Step 1 ready
                </span>
                <span className="font-mono text-[11px]">Citizen Setup</span>
              </div>
            )}

            <div>
              <h1 className="font-heading text-2xl font-bold text-[var(--fg-ink)]">
                {mode === 'signin' ? 'Welcome back' : 'Create your Citizen Account'}
              </h1>
              <p className="text-sm text-[var(--fg-muted)] mt-1">
                {mode === 'signin'
                  ? 'Sign in to access your watched Mumbai wards and saved routes.'
                  : 'Personalise your ward alerts, route clearance, and report tracking.'}
              </p>
            </div>

            {sessionRestoreTimedOut && (
              <div role="status" className="rounded-xl border border-slate-400/30 bg-slate-500/10 p-3 text-xs font-medium text-[var(--fg-muted)]">
                Session restore is taking longer than expected. You can sign in or continue as a guest.
              </div>
            )}

            {!supabase && (
              <div role="status" className="rounded-xl border border-teal-600/20 bg-teal-500/5 p-3 text-xs font-medium text-[var(--fg-muted)]">
                Account sign-in is not configured in this environment. You can still continue as a guest.
              </div>
            )}

            {notice && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-medium text-[#059669]">
                {notice}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-medium text-[#DC2626]">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Aarav Kulkarni"
                      className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3.5 text-sm text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                      Home Mumbai Ward
                    </label>
                    <select
                      value={ward}
                      onChange={(e) => setWard(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 text-sm text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                    >
                      {MUMBAI_WARDS.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3.5 text-sm text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--fg-ink)] mb-1">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3.5 pr-11 text-sm text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--fg-muted)] hover:text-[var(--fg-ink)]"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {mode === 'signup' && password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-[var(--fg-subtle)] overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${strength.pct}%` }}
                        className={`h-full ${strength.color}`}
                      />
                    </div>
                    <div className="text-[11px] text-[var(--fg-muted)]">
                      Password strength: <span className="font-semibold">{strength.label}</span>
                    </div>
                  </div>
                )}
              </div>

              {mode === 'signin' && (
                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 text-[var(--fg-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-[var(--fg-border)] text-[#0D9488]"
                    />
                    Remember me
                  </label>
                  <span className="text-[var(--fg-muted)]">Session persists automatically</span>
                </div>
              )}

              <Button type="submit" variant="primary" loading={busy} trailingArrow className="w-full">
                {mode === 'signin' ? 'Sign In to FloodGuard' : 'Create Free Account'}
              </Button>
            </form>
          </div>

          <div className="mt-6 pt-4 border-t border-[var(--fg-border)] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signin' ? 'signup' : 'signin');
                setError(null);
              }}
              className="hover:text-[var(--fg-ink)]"
            >
              {mode === 'signin' ? (
                <>
                  New to FloodGuard Mumbai?{' '}
                  <span className="font-semibold text-[#0D9488]">Create a free account</span>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <span className="font-semibold text-[#0D9488]">Sign in here</span>
                </>
              )}
            </button>
            {onGuestAccess && (
              <button
                type="button"
                onClick={onGuestAccess}
                className="font-semibold text-[#0D9488] hover:text-[#0F766E]"
              >
                Continue as Guest
              </button>
            )}
            <Link href="/" className="font-semibold text-[var(--fg-ink)] hover:text-[#0D9488]">
              Explore Mumbai Map as Guest →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
