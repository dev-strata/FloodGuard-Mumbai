'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Ambulance,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  Waves,
} from 'lucide-react';
import { LocalPreviewGateway } from '@/components/auth/LocalPreviewGateway';
import { AnimatedButton } from '@/components/ui/Button';
import { SegmentedTabs } from '@/components/ui/MotionPrimitives';
import { StatusBadge } from '@/components/ui/Primitives';
import { enableDevDemoMode, shouldShowLocalPreviewGateway } from '@/lib/devDemoMode';
import { supabase } from '@/lib/supabase';

type PortalRole = 'citizen' | 'dispatch' | 'admin';

const ROLE_META: Record<
  PortalRole,
  { label: string; route: string; accentBg: string; badgeTone: 'danger' | 'info' | 'success' }
> = {
  citizen: {
    label: 'Citizen Portal',
    route: '/citizen',
    accentBg: 'bg-[var(--fg-portal-citizen)] hover:opacity-90',
    badgeTone: 'danger',
  },
  dispatch: {
    label: 'Emergency Operations',
    route: '/dispatch',
    accentBg: 'bg-[var(--fg-portal-dispatch)] hover:opacity-90',
    badgeTone: 'info',
  },
  admin: {
    label: 'Civic Admin',
    route: '/admin',
    accentBg: 'bg-[var(--fg-portal-admin)] hover:opacity-90',
    badgeTone: 'success',
  },
};

function PortalSelectorView() {
  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] py-10 px-4">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-md bg-[var(--fg-navy)] text-white flex items-center justify-center">
              <Waves className="w-5 h-5" />
            </span>
            <span className="font-heading text-sm font-bold text-[var(--fg-ink)]">FloodGuard Mumbai</span>
          </Link>
          <Link
            href="/"
            className="min-h-[44px] px-3.5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] text-xs font-semibold text-[var(--fg-ink)] inline-flex items-center"
          >
            Back to Home
          </Link>
        </div>

        <div className="space-y-1">
          <h1 className="font-heading text-2xl font-bold text-[var(--fg-ink)]">
            Select Your Operational Portal
          </h1>
          <p className="text-xs sm:text-sm text-[var(--fg-secondary)]">
            Each role operates with an independent session, dedicated authentication flow, and specialized dashboard. Choose a panel below to sign in or register.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4">
            <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-citizen-tint)] text-[var(--fg-portal-citizen)] flex items-center justify-center">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">Citizen Portal</h2>
              <p className="text-xs text-[var(--fg-secondary)] mt-1">
                Flood risk screening, journey exposure planner, and anonymous reporting.
              </p>
            </div>
            <div className="flex gap-2">
              <Link
                href="/auth?role=citizen&mode=signin"
                className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-citizen)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <span>Sign In</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/auth?role=citizen&mode=register"
                className="min-h-[44px] px-4 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center"
              >
                Register
              </Link>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4">
            <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-dispatch-tint)] text-[var(--fg-portal-dispatch)] flex items-center justify-center">
              <Ambulance className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">Emergency Operations</h2>
              <p className="text-xs text-[var(--fg-secondary)] mt-1">
                Hospital approach screening and emergency corridor visibility.
              </p>
            </div>
            <div className="flex gap-2">
              <Link
                href="/dispatch"
                className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-dispatch)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <span>Operator Sign In</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-admin-tint)] text-[var(--fg-portal-admin)] flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">Civic Admin</h2>
                <StatusBadge tone="info" label="ADMINISTRATION" />
              </div>
              <p className="text-xs text-[var(--fg-secondary)]">
                Verification workflow, scenario comparison, and audit logs.
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Link
              href="/admin"
              className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-admin)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <span>Operator Sign In</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function AuthPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const view = params.get('view');
  const rawRole = params.get('role');
  const role: PortalRole =
    rawRole === 'dispatch' || rawRole === 'admin' ? rawRole : 'citizen';
  const initialMode =
    params.get('mode') === 'signup' || params.get('mode') === 'register'
      ? 'register'
      : 'signin';

  const [mode, setMode] = useState<'signin' | 'register'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (view === 'portals') {
    return <PortalSelectorView />;
  }

  if (process.env.NODE_ENV === 'development' && shouldShowLocalPreviewGateway() && role === 'citizen') {
    return (
      <LocalPreviewGateway
        onEnterDemo={() => {
          enableDevDemoMode();
          router.replace('/citizen?demo=1');
        }}
      />
    );
  }

  const meta = ROLE_META[role];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Supabase Auth is not configured in this environment.');
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'register') {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (signUpErr) {
          setError(signUpErr.message);
        } else if (data.session) {
          router.replace(meta.route);
        } else {
          setNotice('Check your email to verify your account, then sign in.');
          setMode('signin');
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
        } else {
          router.replace(meta.route);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex flex-col items-center justify-center p-4">
      {/* Subtle Animated Mumbai Monsoon Atmosphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -left-24 h-80 w-80 rounded-full bg-teal-500/15 blur-3xl"
        style={{ animation: 'fg-aurora-drift 14s ease-in-out infinite' }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 -right-24 h-72 w-72 rounded-full bg-sky-500/15 blur-3xl"
        style={{ animation: 'fg-aurora-drift 18s ease-in-out infinite reverse' }}
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 160"
        preserveAspectRatio="none"
        className="pointer-events-none fixed bottom-0 left-0 w-[110%] h-24 sm:h-32 opacity-20 text-[#0D9488]"
        style={{ animation: 'fg-wave-slide 16s ease-in-out infinite' }}
      >
        <path
          fill="currentColor"
          d="M0,96L80,106.7C160,117,320,139,480,133.3C640,128,800,96,960,85.3C1120,75,1280,85,1360,90.7L1440,96L1440,160L0,160Z"
        />
      </svg>

      <div className="relative z-10 w-full max-w-md space-y-4">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--fg-navy)] text-white shadow-sm">
              <span className="absolute inset-0 rounded-xl bg-[#0D9488]/30 animate-ping" />
              <Waves className="relative w-4 h-4" />
            </span>
            <span className="font-heading text-sm font-bold text-[var(--fg-ink)] truncate">
              FloodGuard Mumbai
            </span>
          </Link>
          <Link
            href="/auth?view=portals"
            className="min-h-[40px] px-3 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)]/80 backdrop-blur-md text-xs font-semibold text-[var(--fg-ink)] inline-flex items-center shrink-0 hover:border-[var(--fg-teal)] transition-colors"
          >
            All Portals
          </Link>
        </div>

        {/* Portal Selector Pills */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)]/75 backdrop-blur-md p-1 text-[11px] font-semibold">
          {(
            [
              { id: 'citizen', label: 'Citizen', href: '/auth?role=citizen&mode=signin' },
              { id: 'dispatch', label: 'Emergency', href: '/dispatch' },
              { id: 'admin', label: 'Civic Ops', href: '/admin' },
            ] as const
          ).map((p) => {
            const active = role === p.id;
            return (
              <Link
                key={p.id}
                href={p.href}
                className={`min-h-[34px] rounded-lg px-2 inline-flex items-center justify-center text-center whitespace-nowrap transition-all active:scale-[0.98] ${
                  active
                    ? 'bg-[#0D9488] text-white shadow-sm'
                    : 'text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
                }`}
              >
                {p.label}
              </Link>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge tone={meta.badgeTone} label={meta.label} />
          <SegmentedTabs
            ariaLabel="Authentication mode"
            layoutId="auth-mode-tabs"
            value={mode}
            onChange={(v) => {
              setMode(v as 'signin' | 'register');
              setError(null);
              setNotice(null);
            }}
            items={[
              { id: 'signin', label: 'Sign In' },
              { id: 'register', label: 'Register' },
            ]}
          />
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)]/85 backdrop-blur-xl p-6 space-y-4 shadow-lg"
        >
          <h1 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
            {mode === 'signin' ? `Sign in to ${meta.label}` : `Register for ${meta.label}`}
          </h1>

          {error && (
            <div className="rounded-md bg-[var(--fg-crimson-tint)] p-3 text-xs text-[var(--fg-crimson-ink)]">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md bg-[var(--fg-safe-tint)] p-3 text-xs text-[var(--fg-safe-ink)]">
              {notice}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-semibold text-[var(--fg-ink)]">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[var(--fg-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email address"
                className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] pl-9 pr-3 text-sm text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-xs font-semibold text-[var(--fg-ink)]">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[var(--fg-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] pl-9 pr-10 text-sm text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <AnimatedButton
            type="submit"
            loading={loading}
            leftIcon={<Lock className="w-4 h-4" />}
            className={`w-full ${meta.accentBg}`}
          >
            {mode === 'signin' ? 'Sign In' : 'Create Account'}
          </AnimatedButton>

          <div className="pt-2 border-t border-[var(--fg-border)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-secondary)]">
            <button
              type="button"
              onClick={() => setMode(mode === 'signin' ? 'register' : 'signin')}
              className="font-semibold text-[var(--fg-teal)] hover:underline"
            >
              {mode === 'signin' ? "Don't have an account? Register" : 'Already have an account? Sign In'}
            </button>
            <div className="flex gap-3">
              <Link href="/privacy" className="hover:underline">Privacy</Link>
              <Link href="/terms" className="hover:underline">Terms</Link>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--fg-canvas)]" />}>
      <AuthPageInner />
    </Suspense>
  );
}
