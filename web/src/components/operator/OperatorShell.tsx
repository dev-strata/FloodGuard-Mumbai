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
    <div className="min-h-screen bg-[#F4F7FA] text-[#0C2334] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#163850] bg-[#0C2334] text-white shadow-sm">
        <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {authenticated && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle workspace menu"
                className="lg:hidden p-2 rounded-lg bg-white/10 hover:bg-white/15 transition-colors"
              >
                {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
            )}
            <Link href="/" className="flex items-center gap-2.5 group">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D9488] text-white shadow-sm group-hover:bg-[#14B8A6] transition-colors">
                <Shield className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm sm:text-base font-bold leading-tight tracking-tight">
                  FloodGuard <span className="text-[#5EEAD4]">Mumbai</span> • {workspaceTitle}
                </div>
                <div className="text-[11px] text-slate-300/90">{workspaceSubtitle}</div>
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
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold min-h-[34px] transition-colors ${
                offlineMode
                  ? 'border-[#D97706] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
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
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/15 transition-colors min-h-[34px]"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E11D48]/60 bg-[#E11D48]/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#E11D48]/35 transition-colors min-h-[34px]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {!authenticated ? (
        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-lg space-y-5">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[#F0FDFA] text-[#0D9488] border border-[#0D9488]/20">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#0C2334]">
                  Authorised {workspaceTitle} Sign-In
                </h1>
                <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                  Access to operator incident queues, detailed citizen evidence verification, and immutable audit logs requires a server-issued HttpOnly operator cookie session.
                </p>
              </div>
            </div>

            {!authConfigured && (
              <div className="rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] p-3 text-xs text-[#92400E] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Backend server reports operator authentication is not configured yet. Set <code>OPERATOR_PASSCODE</code> and <code>OPERATOR_SESSION_SECRET</code> in <code>backend/.env</code> (with <code>APP_ENV=development</code> for local HTTP).
                </span>
              </div>
            )}

            <form onSubmit={handleSubmitLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="operator-passcode" className="block text-xs font-semibold text-[#0C2334]">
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
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0C2334] focus:border-[#0D9488] focus:bg-white focus:ring-2 focus:ring-[#0D9488]/15 outline-none transition-all"
                />
              </div>

              {authError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#E11D48]/35 bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]"
                >
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={loggingIn || !passcode.trim()}
                className="w-full rounded-xl bg-[#0C2334] px-4 py-3 text-sm font-semibold text-white hover:bg-[#13354E] disabled:opacity-50 transition-colors min-h-[44px]"
              >
                {loggingIn ? 'Verifying Session...' : `Sign In to ${workspaceTitle}`}
              </button>
            </form>

            <div className="border-t border-[#E2E8F0] pt-3 flex items-center justify-between text-xs text-[#64748B]">
              <span>Public resident?</span>
              <Link href="/citizen" className="font-semibold text-[#0D9488] hover:underline">
                Go to Citizen Workspace →
              </Link>
            </div>
          </div>
        </main>
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row">
          {/* Desktop Left Sidebar */}
          <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-[#E2E8F0] bg-white p-4 justify-between shrink-0">
            <div className="space-y-1">
              <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Workspace Navigation
              </div>
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-150 ${
                      active
                        ? 'bg-[#0C2334] text-white shadow-sm'
                        : 'text-[#475569] hover:bg-[#F4F7FA] hover:text-[#0C2334]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={active ? 'text-[#5EEAD4]' : 'text-[#64748B]'}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-mono tabular-nums ${
                          active
                            ? 'bg-[#0D9488] text-white'
                            : 'bg-[#F4F7FA] text-[#0C2334] border border-[#E2E8F0]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1.5">
              <div className="font-semibold text-[#0C2334] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0D9488]" />
                <span>Authenticated Session</span>
              </div>
              <div className="text-[#64748B]">Role: civic_operator</div>
              {sessionExpiresAt && (
                <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  Expires:{' '}
                  {new Date(sessionExpiresAt).toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              )}
              <div className="pt-1 border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
                Note: Strict third-party cookie blockers (e.g. Brave Shields or Safari ITP) may block cross-domain sign-in cookies between separate frontend and API domains unless cookies are allowed for this site.
              </div>
              <div className="pt-1 border-t border-[#E2E8F0] flex justify-between">
                <Link href="/citizen" className="text-[#0D9488] font-semibold hover:underline">
                  Citizen
                </Link>
                <Link href="/dispatch" className="text-[#0C2334] font-semibold hover:underline">
                  Emergency
                </Link>
                <Link href="/admin" className="text-[#0C2334] font-semibold hover:underline">
                  Civic
                </Link>
              </div>
            </div>
          </aside>

          {/* Mobile/Tablet Navigation Strip */}
          {mobileMenuOpen && (
            <div className="lg:hidden border-b border-[#E2E8F0] bg-white px-4 py-3 space-y-1">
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
                    className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
                      active ? 'bg-[#0C2334] text-white' : 'text-[#0C2334] hover:bg-[#F4F7FA]'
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
          <div className="lg:hidden border-b border-[#E2E8F0] bg-white px-3 py-2 overflow-x-auto flex gap-1.5">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0C2334] text-white'
                      : 'bg-[#F4F7FA] text-[#475569] hover:text-[#0C2334]'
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
