'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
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

export default function OperatorShell({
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
  apiReachable,
  offlineMode,
  onToggleOffline,
  onRefresh,
  onLogin,
  onLogout,
  authError,
  toast,
  onDismissToast,
  workspaceNotificationScope,
  onNavigateNotification,
  children,
}: OperatorShellProps) {
  const [passcode, setPasscode] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || loggingIn) return;
    setLoggingIn(true);
    try {
      await onLogin(passcode.trim());
      setPasscode('');
    } finally {
      setLoggingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F6F8] text-[#172B3A] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#DCE4E9] bg-[#102A43] text-white">
        <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {authenticated && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle workspace menu"
                className="lg:hidden p-2 rounded-lg bg-white/10 hover:bg-white/15"
              >
                {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
            )}
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#176B70] text-white">
                <Shield className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm sm:text-base font-bold leading-tight">
                  FloodGuard <span className="text-[#7DD3D8]">Mumbai</span> • {workspaceTitle}
                </div>
                <div className="text-[11px] text-slate-300">{workspaceSubtitle}</div>
              </div>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <FreshnessIndicator
              telemetry={telemetry}
              offlineMode={offlineMode}
              health={health}
              apiReachable={apiReachable}
            />

            <button
              type="button"
              onClick={onToggleOffline}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold min-h-[34px] ${
                offlineMode
                  ? 'border-[#D69A35] bg-[#FDF5E6] text-[#85580A]'
                  : 'border-white/20 bg-white/10 text-white hover:bg-white/15'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{offlineMode ? 'Offline Mode' : 'Live Mode'}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh workspace data"
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/15 min-h-[34px]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {authenticated && workspaceNotificationScope && (
              <NotificationBell
                workspace={workspaceNotificationScope}
                variant="dark"
                enabled={authenticated}
                offlineMode={offlineMode}
                onNavigateNotification={onNavigateNotification}
              />
            )}

            {authenticated && (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C65B50]/60 bg-[#C65B50]/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C65B50]/35 min-h-[34px]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {sessionChecking && !authenticated ? (
        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-6 shadow-sm text-center space-y-2">
            <div className="text-sm font-semibold text-[#102A43]">Restoring {workspaceTitle} Session...</div>
            <div className="text-xs text-[#627586]">Checking server-issued operator credentials.</div>
          </div>
        </main>
      ) : !authenticated ? (
        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-6 shadow-lg space-y-5">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[#E6F4F4] text-[#176B70]">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#102A43]">
                  Authorised {workspaceTitle} Sign-In
                </h1>
                <p className="text-xs text-[#627586] mt-1 leading-relaxed">
                  Access to operator incident queues, detailed citizen evidence verification, and immutable audit logs requires a server-issued HttpOnly operator cookie session.
                </p>
              </div>
            </div>

            {!authConfigured && (
              <div className="rounded-xl border border-[#D69A35]/45 bg-[#FDF5E6] p-3 text-xs text-[#85580A] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Backend server reports operator authentication is not configured yet. Set <code>OPERATOR_PASSCODE</code> and <code>OPERATOR_SESSION_SECRET</code> in <code>backend/.env</code> (with <code>APP_ENV=development</code> for local HTTP).
                </span>
              </div>
            )}

            <form onSubmit={handleSubmitLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="operator-passcode" className="block text-xs font-semibold text-[#102A43]">
                  Operator Passcode
                </label>
                <input
                  id="operator-passcode"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter configured server operator passcode"
                  className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#172B3A] focus:border-[#176B70] focus:bg-white outline-none"
                />
              </div>

              {authError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#C65B50]/40 bg-[#FCEBE9] px-3 py-2 text-xs text-[#8A2E25]"
                >
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={loggingIn || !passcode.trim()}
                className="w-full rounded-xl bg-[#102A43] px-4 py-3 text-sm font-semibold text-white hover:bg-[#172B3A] disabled:opacity-50 min-h-[44px]"
              >
                {loggingIn ? 'Verifying Session...' : `Sign In to ${workspaceTitle}`}
              </button>
            </form>

            <div className="border-t border-[#DCE4E9] pt-3 flex items-center justify-between text-xs text-[#627586]">
              <span>Public resident?</span>
              <Link href="/citizen" className="font-semibold text-[#176B70] hover:underline">
                Go to Citizen Workspace →
              </Link>
            </div>
          </div>
        </main>
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row">
          {/* Desktop Left Sidebar */}
          <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-[#DCE4E9] bg-white p-4 justify-between shrink-0">
            <div className="space-y-1">
              <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#627586]">
                Workspace Navigation
              </div>
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
                      active
                        ? 'bg-[#102A43] text-white'
                        : 'text-[#627586] hover:bg-[#F3F6F8] hover:text-[#102A43]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-mono tabular-nums ${
                          active ? 'bg-[#176B70] text-white' : 'bg-[#F3F6F8] text-[#102A43]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-1.5">
              <div className="font-semibold text-[#102A43] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#176B70]" />
                <span>Authenticated Session</span>
              </div>
              <div className="text-[#627586]">Role: civic_operator</div>
              {sessionExpiresAt && (
                <div className="text-[11px] font-mono tabular-nums text-[#627586]">
                  Expires:{' '}
                  {new Date(sessionExpiresAt).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              )}
              <div className="pt-1 border-t border-[#DCE4E9] text-[11px] text-[#627586]">
                Note: Strict third-party cookie blockers (e.g. Brave Shields or Safari ITP) may block cross-domain sign-in cookies between separate frontend and API domains unless cookies are allowed for this site.
              </div>
              <div className="pt-1 border-t border-[#DCE4E9] flex justify-between">
                <Link href="/citizen" className="text-[#176B70] font-semibold hover:underline">
                  Citizen
                </Link>
                <Link href="/dispatch" className="text-[#102A43] font-semibold hover:underline">
                  Emergency
                </Link>
                <Link href="/admin" className="text-[#102A43] font-semibold hover:underline">
                  Civic
                </Link>
              </div>
            </div>
          </aside>

          {/* Mobile/Tablet Navigation Strip */}
          {mobileMenuOpen && (
            <div className="lg:hidden border-b border-[#DCE4E9] bg-white px-4 py-3 space-y-1">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold ${
                      active ? 'bg-[#102A43] text-white' : 'text-[#172B3A] hover:bg-[#F3F6F8]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="font-mono text-xs">{item.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Compact Scrollable Tabs for Tablet/Mobile Quick Switch */}
          <div className="lg:hidden border-b border-[#DCE4E9] bg-white px-3 py-2 overflow-x-auto flex gap-1.5">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    active ? 'bg-[#102A43] text-white' : 'bg-[#F3F6F8] text-[#627586]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Workspace Canvas */}
          <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-5 overflow-x-hidden">
            <OfflineBanner
              offlineMode={offlineMode}
              isOfflineSnapshot={telemetry?.provenance?.status === 'offline'}
              cachedAt={telemetry?.updatedAt}
              onToggleLive={onToggleOffline}
            />
            {children}
          </main>
        </div>
      )}

      <ToastNotice
        message={toast?.msg || null}
        tone={toast?.tone || 'info'}
        onDismiss={onDismissToast}
      />
    </div>
  );
}
