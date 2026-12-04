'use client';

import React from 'react';
import Link from 'next/link';
import {
  Shield,
  Ambulance,
  Building2,
  Sun,
  Moon,
  WifiOff,
  Radio,
  PlusCircle,
  ArrowLeftRight,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';

export type WorkspacePersona = 'citizen' | 'dispatch' | 'admin';

interface RoleSwitcherProps {
  persona: WorkspacePersona;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  offlineMode: boolean;
  onToggleOffline: () => void;
  telemetry: TelemetryCondition | null;
  onOpenReportModal?: () => void;
}

const PERSONA_META: Record<
  WorkspacePersona,
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  citizen: {
    label: 'Citizen Navigation',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    icon: <Shield className="w-3.5 h-3.5" />,
  },
  dispatch: {
    label: 'Emergency Access Screening',
    badgeClass: 'bg-red-500/15 text-red-300 border-red-500/35',
    icon: <Ambulance className="w-3.5 h-3.5" />,
  },
  admin: {
    label: 'BMC Civic & Planner Command',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    icon: <Building2 className="w-3.5 h-3.5" />,
  },
};

function getProvenanceBadge(telemetry: TelemetryCondition | null, offlineMode: boolean) {
  const status = offlineMode ? 'offline' : telemetry?.provenance?.status || 'offline';
  const age = telemetry?.provenance?.ageMinutes;

  switch (status) {
    case 'live':
      return {
        label: 'FRESH MODEL • Open-Meteo',
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
        icon: <Radio className="w-3.5 h-3.5 text-emerald-400" />,
      };
    case 'cached':
      return {
        label: `CACHED MODEL • ${age ?? 0}m`,
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
        icon: <Clock className="w-3.5 h-3.5 text-sky-400" />,
      };
    case 'stale':
      return {
        label: `STALE MODEL • ${age ?? '?'}m`,
        cls: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />,
      };
    case 'invalid_timestamp':
      return {
        label: 'UNTRUSTED TIMESTAMP',
        cls: 'bg-red-500/20 text-red-300 border-red-500/50',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-red-400" />,
      };
    case 'simulated':
      return {
        label: 'SIMULATED SCENARIO',
        cls: 'bg-violet-500/20 text-violet-300 border-violet-500/50',
        icon: <Radio className="w-3.5 h-3.5 text-violet-400" />,
      };
    case 'offline':
    default:
      return {
        label: 'OFFLINE BASELINE',
        cls: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
        icon: <WifiOff className="w-3.5 h-3.5 text-amber-400" />,
      };
  }
}

export default function RoleSwitcher({
  persona,
  theme,
  onToggleTheme,
  offlineMode,
  onToggleOffline,
  telemetry,
  onOpenReportModal,
}: RoleSwitcherProps) {
  const isDark = theme === 'dark';
  const meta = PERSONA_META[persona];
  const provBadge = getProvenanceBadge(telemetry, offlineMode);

  return (
    <header
      className={`pointer-events-auto flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border backdrop-blur-xl shadow-2xl transition-colors ${
        isDark
          ? 'bg-slate-950/75 border-slate-800/80 text-slate-100'
          : 'bg-white/82 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center gap-3">
        <Link href="/" className="flex items-center gap-2.5 group">
          <span className="relative flex h-2.5 w-2.5">
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                telemetry?.provenance?.isSimulated
                  ? 'bg-violet-500'
                  : telemetry?.provenance?.isFallback
                  ? 'bg-amber-500'
                  : telemetry?.tidalLockActive
                  ? 'bg-red-500'
                  : 'bg-emerald-500'
              }`}
            />
          </span>
          <div>
            <div className="text-sm font-semibold tracking-tight leading-none flex items-center gap-1.5">
              <span>FloodGuard</span>
              <span className="text-sky-400 font-medium">Mumbai</span>
            </div>
            <div className="text-[10px] opacity-60 tracking-wide uppercase mt-0.5">
              v2.1 Heuristic Flood Intelligence
            </div>
          </div>
        </Link>

        <span
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-xs font-semibold ${meta.badgeClass}`}
        >
          {meta.icon}
          <span>{meta.label}</span>
        </span>

        {telemetry && (
          <div
            title={telemetry.provenance?.note || telemetry.source}
            className={`hidden xl:flex items-center gap-3 pl-3 ml-1 border-l font-mono text-xs ${
              isDark ? 'border-slate-800' : 'border-slate-200'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className="opacity-55">1H EST</span>
              <span className="font-semibold text-sky-400">
                {telemetry.rainfallMmHr !== null ? `${telemetry.rainfallMmHr.toFixed(1)} mm/hr` : 'N/A'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="opacity-55">24H</span>
              <span className="font-semibold text-cyan-300">
                {telemetry.rainfall24hMm !== null ? `${telemetry.rainfall24hMm.toFixed(0)} mm` : 'N/A'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="opacity-55">+6H FCST</span>
              <span className="font-semibold text-indigo-300">
                {telemetry.forecastNext6hMm !== null ? `${telemetry.forecastNext6hMm.toFixed(1)} mm` : 'N/A'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="opacity-55">SEA LVL EST</span>
              <span
                className={`font-semibold ${
                  telemetry.tidalLockActive ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                {telemetry.tideHeightM !== null ? `${telemetry.tideHeightM.toFixed(2)}m` : 'N/A'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {persona === 'citizen' && onOpenReportModal && (
          <button
            type="button"
            onClick={onOpenReportModal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/25 transition-all"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Report Flood</span>
          </button>
        )}

        <Link
          href="/"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
            isDark
              ? 'bg-slate-900/70 text-slate-300 border-slate-800 hover:text-white hover:border-slate-700'
              : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70'
          }`}
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Switch Role</span>
        </Link>

        <button
          type="button"
          onClick={onToggleOffline}
          title={
            telemetry?.provenance?.note ||
            'Toggle Offline Monsoon Baseline Mode'
          }
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono font-semibold border transition-all ${provBadge.cls}`}
        >
          {provBadge.icon}
          <span className="hidden sm:inline">{provBadge.label}</span>
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle Dark or Light Mode"
          className={`p-2 rounded-xl border transition-colors ${
            isDark
              ? 'bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white'
              : 'bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-950'
          }`}
        >
          {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
