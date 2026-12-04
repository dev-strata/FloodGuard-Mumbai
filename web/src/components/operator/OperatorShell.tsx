'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ChevronDown,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Menu,
  RefreshCw,
  Shield,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  InAppNotificationItem,
  NotificationWorkspace,
  SystemHealthStatus,
  TelemetryCondition,
} from '@shared/types';
import {
  FreshnessIndicator,
  OfflineBanner,
  ToastNotice,
} from '@/components/ui/Primitives';
import { Button } from '@/components/ui/Button';
import { ThemeToggle } from '@/components/ui/MotionPrimitives';
import { NotificationBell } from '@/components/notifications/NotificationCentre';

export interface OperatorNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

interface OperatorShellProps {
  workspaceTitle: string;
  workspaceSubtitle: string;
  navItems: OperatorNavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  authenticated: boolean;
  sessionChecking?: boolean;
  authConfigured?: boolean;
  sessionExpiresAt?: string | null;
  telemetry: TelemetryCondition | null;
  health?: SystemHealthStatus | null;
  apiReachable?: boolean;
  offlineMode: boolean;
  onToggleOffline: () => void;
  onRefresh: () => void;
  onLogin: (passcode: string) => Promise<void>;
  onLogout: () => Promise<void>;
  authError: string | null;
  toast: { msg: string; tone: 'info' | 'success' | 'error' } | null;
  onDismissToast: () => void;
  workspaceNotificationScope?: NotificationWorkspace;
  onNavigateNotification?: (item: InAppNotificationItem) => void;
  children: React.ReactNode;
}

export function OperatorShell({
  workspaceTitle,
  workspaceSubtitle,
  navItems,
  activeTab,
  onSelectTab,
  authenticated,
  sessionChecking = false,
  authConfigured = true,
  sessionExpiresAt,
  telemetry,
  health,
  apiReachable = true,
  offlineMode,
  onToggleOffline,
  onRefresh,
  onLogin,
  onLogout,
  authError,
  toast,
  onDismissToast,
  workspaceNotificationScope = 'civic',
  onNavigateNotification,
  children,
}: OperatorShellProps) {
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [cookieHelpOpen, setCookieHelpOpen] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const isEmergency = workspaceNotificationScope === 'emergency';

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    try {
      await onLogin(passcode);
    } finally {
      setLoggingIn(false);
    }
  };

  if (sessionChecking && !authenticated) {
    return (
      <div className="min-h-screen bg-[var(--fg-canvas)] flex items-center justify-center p-4">
        <div className="w-full max-w-md civic-card rounded-2xl p-6 text-center space-y-3">
          <div className="mx-auto w-11 h-11 rounded-xl bg-teal-500/15 text-[#0D9488] flex items-center justify-center animate-pulse">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h1 className="text-base font-bold text-[var(--fg-ink)]">{workspaceTitle}</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            Restoring authorised operator session...
          </p>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[var(--fg-canvas)] flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-md civic-card rounded-2xl p-6 md:p-7 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  isEmergency
                    ? 'bg-red-500/12 text-[#DC2626]'
                    : 'bg-teal-500/12 text-[#0D9488]'
                }`}
              >
                <Shield className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                  Authorised Operations Gate
                </div>
                <h1 className="text-lg font-bold text-[var(--fg-ink)] truncate">
                  {workspaceTitle}
                </h1>
              </div>
            </div>
            <span
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                apiReachable
                  ? 'bg-emerald-500/10 text-[#059669]'
                  : 'bg-amber-500/10 text-[#D97706]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  apiReachable ? 'bg-[#059669] animate-pulse' : 'bg-[#D97706]'
                }`}
              />
              {apiReachable ? 'API Ready' : 'Offline'}
            </span>
          </div>

          {/* Explicit Role Selector Pill */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--fg-subtle)] p-1">
            <Link
              href="/dispatch"
              className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold flex items-center justify-center transition-all ${
                isEmergency
                  ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
              }`}
            >
              Emergency Dispatch Ops
            </Link>
            <Link
              href="/admin"
              className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold flex items-center justify-center transition-all ${
                !isEmergency
                  ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
              }`}
            >
              Civic Governance
            </Link>
          </div>

          {!authConfigured && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
              <span>
                Operator authentication is not configured on the backend. Set{' '}
                <code className="font-mono font-semibold">OPERATOR_PASSCODE</code> /{' '}
                <code className="font-mono font-semibold">EMERGENCY_PASSCODE</code>.
              </span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label
                htmlFor="op-passcode"
                className="block text-xs font-semibold text-[var(--fg-ink)] mb-1.5"
              >
                {isEmergency ? 'Emergency Operations Passcode' : 'Civic Operator Passcode'}
              </label>
              <div className="relative">
                <input
                  id="op-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter operator passcode"
                  autoComplete="current-password"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3.5 pr-11 text-sm text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--fg-muted)] hover:text-[var(--fg-ink)]"
                >
                  {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-medium text-[#DC2626]">
                {authError}
              </div>
            )}

            <Button
              type="submit"
              variant={isEmergency ? 'danger' : 'primary'}
              loading={loggingIn}
              trailingArrow
              disabled={!authConfigured || !passcode.trim()}
              leftIcon={<Lock className="w-4 h-4" />}
              className="w-full"
            >
              {loggingIn ? 'Verifying session...' : 'Sign In to Operations'}
            </Button>
          </form>

          {/* Collapsible Brave / Safari cross-site cookie notice */}
          <div className="border-t border-[var(--fg-border)] pt-3 space-y-2">
            <button
              type="button"
              onClick={() => setCookieHelpOpen((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-[var(--fg-muted)] hover:text-[var(--fg-ink)]"
            >
              <span>Trouble signing in on Brave or Safari?</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  cookieHelpOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {cookieHelpOpen && (
              <p className="text-[11px] text-[var(--fg-muted)] leading-relaxed bg-[var(--fg-subtle)] rounded-xl p-2.5">
                Operator sessions use cross-site <code className="font-mono">HttpOnly</code>{' '}
                cookies (<code className="font-mono">SameSite=None</code>). If your browser
                blocks third-party cookies (Brave Shields or Safari ITP), allow cookies for this
                domain.
              </p>
            )}

            <div className="flex items-center justify-between pt-1 text-xs">
              <Link
                href="/citizen"
                className="font-semibold text-[#0D9488] hover:underline"
              >
                Not an operator? Switch to Citizen Portal →
              </Link>
              <ThemeToggle />
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] flex flex-col">
      {/* Slim 64px Sticky Glassmorphic Header */}
      <header className="sticky top-0 z-30 h-16 bg-[var(--fg-surface)]/85 backdrop-blur-md border-b border-[var(--fg-border)] px-4 lg:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--fg-border)] text-[var(--fg-ink)]"
            aria-label="Toggle workspace navigation"
          >
            {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <Link href="/" className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 ${
                isEmergency ? 'bg-[#DC2626]' : 'bg-[#0C2D48] dark:bg-[#0D9488]'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-heading font-bold text-sm text-[var(--fg-ink)] truncate">
                  {workspaceTitle}
                </span>
                <span
                  className={`hidden sm:inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    isEmergency
                      ? 'bg-red-500/10 text-[#DC2626]'
                      : 'bg-indigo-500/10 text-[#4F46E5]'
                  }`}
                >
                  {isEmergency ? 'Emergency Ops' : 'Civic Admin'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--fg-muted)] truncate hidden sm:block">
                {workspaceSubtitle}
              </p>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-2">
            {telemetry && (
              <FreshnessIndicator
                telemetry={telemetry}
                offlineMode={offlineMode}
                health={health}
                apiReachable={apiReachable}
              />
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                apiReachable
                  ? 'bg-emerald-500/10 text-[#059669]'
                  : 'bg-red-500/10 text-[#DC2626]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  apiReachable ? 'bg-[#059669] animate-pulse' : 'bg-[#DC2626]'
                }`}
              />
              {apiReachable ? 'API Live' : 'API Down'}
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleOffline}
            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold border transition-colors ${
              offlineMode
                ? 'border-amber-500/30 bg-amber-500/10 text-[#D97706]'
                : 'border-[var(--fg-border)] bg-[var(--fg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
            }`}
            title="Toggle Offline Replay Mode"
          >
            <WifiOff className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{offlineMode ? 'Offline' : 'Live'}</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-ink)]"
            aria-label="Refresh workspace"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <NotificationBell workspace={workspaceNotificationScope} />

          <ThemeToggle />

          <Button
            variant="ghost"
            size="sm"
            onClick={() => void onLogout()}
            leftIcon={<LogOut className="w-3.5 h-3.5" />}
            className="shrink-0"
          >
            <span className="hidden sm:inline">Sign Out</span>
          </Button>
        </div>
      </header>

      {offlineMode && (
        <OfflineBanner
          offlineMode={offlineMode}
          isOfflineSnapshot={offlineMode}
          onToggleLive={onToggleOffline}
        />
      )}

      <div className="flex-1 flex relative min-w-0">
        {/* Clean 248px Sidebar */}
        <aside
          className={`${
            mobileNavOpen ? 'fixed inset-y-16 left-0 z-30 flex' : 'hidden'
          } lg:static lg:flex w-[248px] shrink-0 flex-col justify-between bg-[var(--fg-surface)] border-r border-[var(--fg-border)] p-3`}
        >
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`relative w-full min-h-[44px] flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'text-[var(--fg-ink)] bg-[var(--fg-teal-soft)]'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={`op-nav-${workspaceNotificationScope}`}
                      className={`absolute left-0 top-2 bottom-2 w-1 rounded-r-full ${
                        isEmergency ? 'bg-[#DC2626]' : 'bg-[#0D9488]'
                      }`}
                    />
                  )}
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className={active ? 'text-[#0D9488]' : ''}>{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="rounded-full bg-[var(--fg-subtle)] px-2 py-0.5 text-[10px] font-mono font-bold text-[var(--fg-ink)]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Bottom Session Chip + 3-Pill Workspace Switcher */}
          <div className="mt-4 rounded-xl bg-[var(--fg-subtle)]/70 p-3 space-y-2.5 border border-[var(--fg-border)]">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--fg-ink)]">
                {isEmergency ? 'emergency_operator' : 'civic_operator'}
              </span>
              {sessionExpiresAt && (
                <span className="font-mono text-[10px] text-[var(--fg-muted)]">
                  Exp {new Date(sessionExpiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--fg-surface)] p-1 border border-[var(--fg-border)]">
              <Link
                href="/citizen"
                className="rounded-md py-1.5 text-center text-[10px] font-semibold text-[var(--fg-muted)] hover:text-[var(--fg-ink)]"
              >
                Citizen
              </Link>
              <Link
                href="/dispatch"
                className={`rounded-md py-1.5 text-center text-[10px] font-semibold ${
                  isEmergency
                    ? 'bg-[#DC2626] text-white'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
                }`}
              >
                Emergency
              </Link>
              <Link
                href="/admin"
                className={`rounded-md py-1.5 text-center text-[10px] font-semibold ${
                  !isEmergency
                    ? 'bg-[#0D9488] text-white'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg-ink)]'
                }`}
              >
                Civic
              </Link>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 p-4 lg:p-6 overflow-x-hidden">{children}</main>
      </div>

      {toast && <ToastNotice message={toast.msg} tone={toast.tone} onDismiss={onDismissToast} />}
    </div>
  );
}

export default OperatorShell;
