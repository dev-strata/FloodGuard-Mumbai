'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  FlaskConical,
  HelpCircle,
  Hospital,
  Info,
  Layers,
  MapPin,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { SEVERITY_COLORS, URBAN_PALETTE, type SeverityLevel } from '@shared/constants';
import type {
  EvidenceStatus,
  OperationalStatus,
  RiskCategory,
  SystemHealthStatus,
  TelemetryCondition,
  TelemetryStatus,
} from '@shared/types';

export type BadgeTone =
  | 'live'
  | 'cached'
  | 'stale'
  | 'offline'
  | 'simulated'
  | 'modelled'
  | 'reported'
  | 'corroborated'
  | 'verified'
  | 'rejected'
  | 'resolved'
  | 'unknown'
  | 'unavailable'
  | 'accessible'
  | 'restricted'
  | 'isolated'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral';

const TONE_MAP: Record<
  BadgeTone,
  { label: string; bg: string; text: string; border: string; icon: React.ReactNode }
> = {
  live: {
    label: 'LIVE MODEL',
    bg: 'bg-[#E6F4F4]',
    text: 'text-[#115256]',
    border: 'border-[#176B70]/30',
    icon: <Radio className="w-3.5 h-3.5 shrink-0" />,
  },
  cached: {
    label: 'CACHED',
    bg: 'bg-[#EBF3FA]',
    text: 'text-[#102A43]',
    border: 'border-[#102A43]/20',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
  },
  stale: {
    label: 'STALE DATA',
    bg: 'bg-[#FDF5E6]',
    text: 'text-[#85580A]',
    border: 'border-[#D69A35]/40',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
  },
  offline: {
    label: 'OFFLINE BASELINE',
    bg: 'bg-[#FDF5E6]',
    text: 'text-[#85580A]',
    border: 'border-[#D69A35]/45',
    icon: <WifiOff className="w-3.5 h-3.5 shrink-0" />,
  },
  simulated: {
    label: 'SIMULATED DEMO',
    bg: 'bg-[var(--fg-info-tint)]',
    text: 'text-[var(--fg-info-ink)]',
    border: 'border-[var(--fg-info)]/35',
    icon: <FlaskConical className="w-3.5 h-3.5 shrink-0" />,
  },
  modelled: {
    label: 'MODELLED',
    bg: 'bg-[#F1F5F9]',
    text: 'text-[#102A43]',
    border: 'border-[#DCE4E9]',
    icon: <Layers className="w-3.5 h-3.5 shrink-0" />,
  },
  reported: {
    label: 'REPORTED',
    bg: 'bg-[#FDF5E6]',
    text: 'text-[#85580A]',
    border: 'border-[#D69A35]/40',
    icon: <MapPin className="w-3.5 h-3.5 shrink-0" />,
  },
  corroborated: {
    label: 'CORROBORATED',
    bg: 'bg-[#FEF3C7]',
    text: 'text-[#92400E]',
    border: 'border-[#D97706]/40',
    icon: <Users className="w-3.5 h-3.5 shrink-0" />,
  },
  verified: {
    label: 'OPERATOR VERIFIED',
    bg: 'bg-[#FCEBE9]',
    text: 'text-[#8A2E25]',
    border: 'border-[#C65B50]/45',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  },
  rejected: {
    label: 'DISMISSED',
    bg: 'bg-[#F1F5F9]',
    text: 'text-[#627586]',
    border: 'border-[#DCE4E9]',
    icon: <X className="w-3.5 h-3.5 shrink-0" />,
  },
  resolved: {
    label: 'OP. RESOLVED',
    bg: 'bg-[#E6F4F4]',
    text: 'text-[#115256]',
    border: 'border-[#176B70]/35',
    icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" />,
  },
  unknown: {
    label: 'UNKNOWN',
    bg: 'bg-[#F1F5F9]',
    text: 'text-[#52606D]',
    border: 'border-[#CBD5E1]',
    icon: <HelpCircle className="w-3.5 h-3.5 shrink-0" />,
  },
  unavailable: {
    label: 'UNAVAILABLE',
    bg: 'bg-[#F1F5F9]',
    text: 'text-[#52606D]',
    border: 'border-[#CBD5E1]',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" />,
  },
  accessible: {
    label: 'MODELLED ACCESSIBLE',
    bg: 'bg-[#E6F4F4]',
    text: 'text-[#115256]',
    border: 'border-[#176B70]/30',
    icon: <Hospital className="w-3.5 h-3.5 shrink-0" />,
  },
  restricted: {
    label: 'POTENTIALLY RESTRICTED',
    bg: 'bg-[#FDF5E6]',
    text: 'text-[#85580A]',
    border: 'border-[#D69A35]/40',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
  },
  isolated: {
    label: 'NO CLEAR GRAPH ROUTE',
    bg: 'bg-[var(--fg-crimson-tint)]',
    text: 'text-[var(--fg-crimson-ink)]',
    border: 'border-[var(--fg-crimson)]/40',
    icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" />,
  },
  success: {
    label: 'CONFIRMED',
    bg: 'bg-[var(--fg-safe-tint)]',
    text: 'text-[var(--fg-safe-ink)]',
    border: 'border-[var(--fg-safe)]/35',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  },
  warning: {
    label: 'WARNING',
    bg: 'bg-[var(--fg-amber-tint)]',
    text: 'text-[var(--fg-amber-ink)]',
    border: 'border-[var(--fg-amber)]/35',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
  },
  danger: {
    label: 'CRITICAL',
    bg: 'bg-[var(--fg-crimson-tint)]',
    text: 'text-[var(--fg-crimson-ink)]',
    border: 'border-[var(--fg-crimson)]/35',
    icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0" />,
  },
  info: {
    label: 'INFO',
    bg: 'bg-[var(--fg-info-tint)]',
    text: 'text-[var(--fg-info-ink)]',
    border: 'border-[var(--fg-info)]/35',
    icon: <Info className="w-3.5 h-3.5 shrink-0" />,
  },
  neutral: {
    label: 'NEUTRAL',
    bg: 'bg-[var(--fg-subtle)]',
    text: 'text-[var(--fg-secondary)]',
    border: 'border-[var(--fg-border)]',
    icon: <HelpCircle className="w-3.5 h-3.5 shrink-0" />,
  },
};

export function telemetryToBadgeTone(
  status?: TelemetryStatus | null,
  offlineMode = false
): BadgeTone {
  if (offlineMode) return 'simulated';
  switch (status) {
    case 'live':
      return 'live';
    case 'cached':
      return 'cached';
    case 'partial':
    case 'stale':
    case 'invalid_timestamp':
      return 'stale';
    case 'simulated':
      return 'simulated';
    case 'offline':
      return 'offline';
    case 'unavailable':
    default:
      return 'unavailable';
  }
}

export function evidenceToBadgeTone(ev?: EvidenceStatus | null): BadgeTone {
  switch (ev) {
    case 'verified':
      return 'verified';
    case 'corroborated':
      return 'corroborated';
    case 'reported':
      return 'reported';
    case 'rejected':
      return 'rejected';
    case 'predicted_risk':
    default:
      return 'modelled';
  }
}

export function StatusBadge({
  tone,
  label,
  className = '',
}: {
  tone: BadgeTone;
  label?: string;
  className?: string;
}) {
  const cfg = TONE_MAP[tone] || TONE_MAP.unknown;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-semibold tracking-tight whitespace-nowrap ${cfg.bg} ${cfg.text} ${cfg.border} ${className}`}
    >
      {cfg.icon}
      <span>{label || cfg.label}</span>
    </span>
  );
}

export type ProvenanceLabel =
  | 'LIVE'
  | 'CACHED'
  | 'HISTORICAL'
  | 'OFFLINE BASELINE'
  | 'SIMULATED DEMO'
  | 'UNAVAILABLE';

export function mapFreshnessToProvenance(
  status?: TelemetryStatus | 'historical' | null,
  offlineMode = false
): { label: ProvenanceLabel; tone: BadgeTone } {
  if (offlineMode) return { label: 'OFFLINE BASELINE', tone: 'offline' };
  switch (status) {
    case 'live':
      return { label: 'LIVE', tone: 'live' };
    case 'cached':
    case 'stale':
    case 'partial':
      return { label: 'CACHED', tone: 'cached' };
    case 'historical':
      return { label: 'HISTORICAL', tone: 'info' };
    case 'offline':
      return { label: 'OFFLINE BASELINE', tone: 'offline' };
    case 'simulated':
      return { label: 'SIMULATED DEMO', tone: 'simulated' };
    case 'invalid_timestamp':
    case 'unavailable':
    default:
      return { label: 'UNAVAILABLE', tone: 'unavailable' };
  }
}

export function ProvenanceBadge({
  status,
  offlineMode = false,
  className = '',
}: {
  status?: TelemetryStatus | 'historical' | null;
  offlineMode?: boolean;
  className?: string;
}) {
  const { label, tone } = mapFreshnessToProvenance(status, offlineMode);
  return <StatusBadge tone={tone} label={label} className={className} />;
}

export function Popover({
  trigger,
  children,
  align = 'right',
  className = '',
}: {
  trigger: (props: { open: boolean; toggle: () => void; ref: React.RefObject<HTMLButtonElement | null> }) => React.ReactNode;
  children: React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  return (
    <div className={`relative inline-block ${className}`}>
      {trigger({ open, toggle: () => setOpen((v) => !v), ref: triggerRef })}
      {open && (
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} mt-2 z-50 w-72 rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3.5 shadow-lg focus:outline-none`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function Disclosure({
  title,
  defaultOpen = false,
  children,
  className = '',
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <div className={`rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] rounded-md transition-colors"
      >
        <span>{title}</span>
        <ChevronDown className={`w-4 h-4 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId} className="px-3.5 pb-3.5 pt-1 text-xs text-[var(--fg-secondary)]">
          {children}
        </div>
      )}
    </div>
  );
}

export function RiskIndicator({
  score,
  category,
  severity,
  compact = false,
}: {
  score: number;
  category: RiskCategory;
  severity: SeverityLevel;
  compact?: boolean;
}) {
  const sev = SEVERITY_COLORS[severity] || SEVERITY_COLORS.caution;
  const catLabels: Record<RiskCategory, string> = {
    low: 'Low Modelled Risk',
    moderate: 'Moderate Modelled Risk',
    high: 'Elevated Modelled Risk',
    severe: 'High Modelled Risk',
  };
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 ${compact ? 'text-xs' : 'text-sm'}`}
      style={{
        backgroundColor: sev.lightBg,
        color: sev.lightText,
        borderColor: sev.border,
      }}
    >
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ backgroundColor: sev.hex }}
        aria-hidden="true"
      />
      <span className="font-semibold">{catLabels[category] || sev.label}</span>
      <span className="font-mono font-bold tabular-nums">{score.toFixed(0)}/100</span>
    </div>
  );
}

export function FreshnessIndicator({
  telemetry,
  offlineMode,
  health,
  apiReachable,
  queuedCount = 0,
}: {
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  health?: SystemHealthStatus | null;
  apiReachable?: boolean;
  queuedCount?: number;
}) {
  const [open, setOpen] = React.useState(false);

  const hasTelemetry = Boolean(telemetry?.provenance?.status);
  const apiConnected = Boolean(health) && apiReachable !== false;
  const weatherTone = telemetryToBadgeTone(telemetry?.provenance?.status, offlineMode);
  const age = telemetry?.provenance?.ageMinutes;
  const sourceLabel = telemetry?.provenance?.source || 'No feed loaded';

  const weatherLabel =
    offlineMode
      ? 'SIMULATED DEMO'
      : weatherTone === 'live'
      ? `Weather LIVE${age !== null && age !== undefined ? ` • ${age}m ago` : ''}`
      : weatherTone === 'cached'
      ? `Weather CACHED • ${age ?? 0}m ago`
      : weatherTone === 'stale'
      ? telemetry?.provenance?.status === 'partial'
        ? 'Weather PARTIAL FEED'
        : `Weather STALE${age !== null && age !== undefined ? ` • ${age}m ago` : ''}`
      : weatherTone === 'simulated'
      ? 'SIMULATED SCENARIO'
      : weatherTone === 'offline'
      ? 'DEMO SNAPSHOT'
      : telemetry?.provenance?.status === 'unavailable'
      ? 'WEATHER UNAVAILABLE'
      : apiConnected
      ? 'API CONNECTED'
      : 'API UNREACHABLE';

  const pillTone: BadgeTone =
    weatherTone !== 'unavailable'
      ? weatherTone
      : apiConnected
      ? health?.degraded
        ? 'stale'
        : 'live'
      : 'unavailable';

  const dbLabel = !health
    ? 'CHECKING...'
    : health.persistence.degraded
    ? `DEGRADED (${health.persistence.dbWriteFailures}w/${health.persistence.dbReadFailures}r err)`
    : health.persistence.supabaseConfigured || health.persistence.mode === 'supabase_postgres'
    ? 'SUPABASE POSTGRES'
    : 'LOCAL JSON FALLBACK';

  const graphLabel = health
    ? `LOADED (${health.nodes.toLocaleString()} nodes / ${health.edges.toLocaleString()} edges)`
    : 'PENDING';

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={`Weather source: ${sourceLabel} • Click for API, Database, Graph & Queue status`}
        className="focus:outline-none focus:ring-2 focus:ring-[#176B70] rounded-full"
      >
        <StatusBadge tone={pillTone} label={weatherLabel} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="System connectivity and data freshness"
          className="absolute right-0 top-full mt-2 w-72 sm:w-80 rounded-xl border border-[#DCE4E9] bg-white p-3.5 text-left text-xs text-[#172B3A] shadow-xl z-50 space-y-2"
        >
          <div className="flex items-center justify-between border-b border-[#DCE4E9] pb-1.5">
            <span className="font-bold text-[#102A43]">System Health &amp; Provenance</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[#627586] hover:text-[#102A43]"
              aria-label="Close system health panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-1.5 font-mono text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-[#627586]">API:</span>
              <span className={apiConnected ? 'font-semibold text-[#115256]' : 'font-semibold text-[#8A2E25]'}>
                {apiConnected ? 'CONNECTED' : 'UNREACHABLE'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#627586]">Database:</span>
              <span
                className={
                  health?.persistence?.degraded
                    ? 'font-semibold text-[#8A2E25]'
                    : dbLabel.includes('SUPABASE')
                    ? 'font-semibold text-[#115256]'
                    : 'font-semibold text-[#85580A]'
                }
              >
                {dbLabel}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#627586]">Weather:</span>
              <span className="font-semibold text-[#102A43] text-right">
                {telemetry?.provenance?.weatherStatus
                  ? `${telemetry.provenance.weatherStatus.toUpperCase()} • Marine ${(telemetry.provenance.marineStatus || 'unknown').toUpperCase()}`
                  : weatherLabel}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#627586]">Graph:</span>
              <span className="font-semibold text-[#102A43] text-right">{graphLabel}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#627586]">Local Queue:</span>
              <span className="font-semibold text-[#102A43]">
                {queuedCount > 0 ? `${queuedCount} pending sync` : offlineMode ? 'OFFLINE SIMULATED' : 'AVAILABLE (0 queued)'}
              </span>
            </div>
          </div>
          {telemetry?.updatedAt && (
            <div className="pt-1 border-t border-[#DCE4E9] text-[10px] text-[#627586]">
              Last fetched: {new Date(telemetry.updatedAt).toLocaleTimeString('en-IN')} IST ({sourceLabel})
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  subtext,
  tone = 'default',
  leftAccent,
  icon,
}: {
  label: string;
  value: string;
  subtext?: string;
  tone?: 'default' | 'teal' | 'amber' | 'coral' | 'simulated' | 'muted';
  leftAccent?: 'crimson' | 'amber' | 'teal' | 'slate';
  icon?: React.ReactNode;
}) {
  const toneStyles: Record<string, string> = {
    default: 'bg-white border-[#E2E8F0] text-[#0C2334]',
    teal: 'bg-[#E6F4F4] border-[#176B70]/25 text-[#102A43]',
    amber: 'bg-[#FDF5E6] border-[#D69A35]/35 text-[#172B3A]',
    coral: 'bg-[#FCEBE9] border-[#C65B50]/35 text-[#8A2E25]',
    simulated: 'bg-[var(--fg-info-tint)] border-[var(--fg-info)]/30 text-[var(--fg-info-ink)]',
    muted: 'bg-[#F8FAFB] border-[#DCE4E9] text-[#52606D]',
  };
  const leftAccentStyles: Record<NonNullable<typeof leftAccent>, { card: string; iconWrap: string }> = {
    crimson: {
      card: 'bg-white border-[#E2E8F0] border-l-4 border-l-[#E11D48] text-[#0C2334] shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:border-l-[#E11D48] hover:shadow-md transition-all duration-150',
      iconWrap: 'bg-[#FFF1F2] text-[#E11D48]',
    },
    amber: {
      card: 'bg-white border-[#E2E8F0] border-l-4 border-l-[#D97706] text-[#0C2334] shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:border-l-[#D97706] hover:shadow-md transition-all duration-150',
      iconWrap: 'bg-[#FFFBEB] text-[#D97706]',
    },
    teal: {
      card: 'bg-white border-[#E2E8F0] border-l-4 border-l-[#0D9488] text-[#0C2334] shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:border-l-[#0D9488] hover:shadow-md transition-all duration-150',
      iconWrap: 'bg-[#F0FDFA] text-[#0D9488]',
    },
    slate: {
      card: 'bg-white border-[#E2E8F0] border-l-4 border-l-[#475569] text-[#0C2334] shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:border-l-[#475569] hover:shadow-md transition-all duration-150',
      iconWrap: 'bg-[#F1F5F9] text-[#475569]',
    },
  };

  if (leftAccent) {
    const accent = leftAccentStyles[leftAccent];
    return (
      <div className={`rounded-xl border p-4 ${accent.card}`}>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#475569]">
          <span>{label}</span>
          {icon && (
            <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${accent.iconWrap}`}>
              {icon}
            </span>
          )}
        </div>
        <div className="mt-2 font-mono text-2xl font-bold tabular-nums tracking-tight text-[#0C2334]">
          {value}
        </div>
        {subtext && <p className="mt-1 text-xs text-[#64748B] leading-snug">{subtext}</p>}
      </div>
    );
  }

  return (
    <div className={`rounded-xl border p-4 ${toneStyles[tone]}`}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#627586]">
        <span>{label}</span>
        {icon}
      </div>
      <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums tracking-tight">
        {value}
      </div>
      {subtext && <p className="mt-1 text-xs text-[#627586] leading-snug">{subtext}</p>}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold text-[#0C2334] tracking-tight">{title}</h2>
        {subtitle && <p className="text-sm text-[#64748B] mt-0.5">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white px-6 py-8 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F6F8] text-[#627586]">
        {icon || <Info className="w-5 h-5" />}
      </div>
      <h3 className="text-sm font-semibold text-[#102A43]">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-sm text-[#627586] leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-20 rounded-xl border border-[#DCE4E9] bg-white p-4 animate-pulse"
        >
          <div className="h-3.5 w-1/3 rounded bg-[#E2E8F0]" />
          <div className="mt-3 h-3 w-3/4 rounded bg-[#F1F5F9]" />
        </div>
      ))}
    </div>
  );
}

export function ErrorBanner({
  title = 'Unable to load latest data',
  message,
  staleNote,
  onRetry,
}: {
  title?: string;
  message: string;
  staleNote?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[#C65B50]/40 bg-[#FCEBE9] px-4 py-3 text-sm text-[#8A2E25] flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        <div>
          <div className="font-semibold">{title}</div>
          <div className="text-xs mt-0.5">{message}</div>
          {staleNote && <div className="text-xs font-medium mt-1">{staleNote}</div>}
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#C65B50]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#8A2E25] hover:bg-[#FFF5F4] min-h-[36px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

export function OfflineBanner({
  offlineMode,
  isOfflineSnapshot,
  cachedAt,
  queuedCount = 0,
  onRetrySync,
  onToggleLive,
}: {
  offlineMode: boolean;
  isOfflineSnapshot: boolean;
  cachedAt?: string | null;
  queuedCount?: number;
  onRetrySync?: () => void;
  onToggleLive?: () => void;
}) {
  if (!offlineMode && !isOfflineSnapshot && queuedCount === 0) return null;
  return (
    <div className="rounded-xl border border-[#D69A35]/45 bg-[#FDF5E6] px-4 py-3 text-sm text-[#85580A] flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <WifiOff className="w-4 h-4 mt-0.5 shrink-0" />
        <div>
          <div className="font-semibold">
            {offlineMode
              ? 'Simulated / Offline Demo Scenario Active (Not Live Weather)'
              : isOfflineSnapshot
              ? 'Live Weather Feed Unavailable: Serving Offline Baseline Without Fake Rainfall'
              : 'Pending Offline Reports Ready to Sync'}
          </div>
          <p className="text-xs mt-0.5">
            {cachedAt ? `Snapshot time: ${cachedAt}. ` : ''}
            {queuedCount > 0
              ? `${queuedCount} report(s) saved locally waiting for server confirmation.`
              : 'No queued local submissions.'}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {queuedCount > 0 && onRetrySync && (
          <button
            type="button"
            onClick={onRetrySync}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#176B70] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#115256] min-h-[36px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync Queue</span>
          </button>
        )}
        {offlineMode && onToggleLive && (
          <button
            type="button"
            onClick={onToggleLive}
            className="rounded-lg border border-[#D69A35]/50 bg-white px-3 py-1.5 text-xs font-semibold text-[#85580A] hover:bg-[#FEF3C7] min-h-[36px]"
          >
            Return to Live Attempt
          </button>
        )}
      </div>
    </div>
  );
}

export function InfoTooltip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="More explanation"
        className="p-0.5 text-[#627586] hover:text-[#102A43] rounded"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span className="absolute z-40 bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-60 rounded-lg border border-[#DCE4E9] bg-[#102A43] p-2.5 text-xs text-white shadow-lg leading-relaxed">
          {text}
        </span>
      )}
    </span>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A43]/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-xl"
      >
        <h3 className="text-base font-semibold text-[#102A43]">{title}</h3>
        <p className="mt-2 text-sm text-[#627586] leading-relaxed">{message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[#DCE4E9] bg-white px-4 py-2 text-sm font-medium text-[#172B3A] hover:bg-[#F3F6F8] min-h-[40px]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-sm font-semibold text-white min-h-[40px] ${
              destructive
                ? 'bg-[#C65B50] hover:bg-[#A8483E]'
                : 'bg-[#176B70] hover:bg-[#115256]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MapLegendPanel({
  showEmergency = false,
  showSimulated = false,
}: {
  showEmergency?: boolean;
  showSimulated?: boolean;
}) {
  return (
    <div className="rounded-xl border border-[#DCE4E9] bg-white/95 backdrop-blur p-3 text-xs text-[#172B3A] shadow-sm space-y-2">
      <div className="font-semibold text-[#102A43] flex items-center justify-between gap-2">
        <span>Map Symbol Guide</span>
        <span className="text-[11px] font-normal text-[#627586]">Not probability</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <div className="flex items-center gap-2">
          <span className="w-6 border-t-2 border-dashed border-[#176B70]" aria-hidden="true" />
          <span>Modelled corridor (Low 0–24)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 border-t-2 border-dashed border-[#D69A35]" aria-hidden="true" />
          <span>Moderate / Elevated (25–74)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 border-t-2 border-dashed border-[#C65B50]" aria-hidden="true" />
          <span>High modelled risk (75–100)</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-3.5 h-3.5 rounded-full border-2 border-[#D69A35] bg-white shrink-0"
            aria-hidden="true"
          />
          <span>Reported hazard (unverified)</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-3.5 h-3.5 rounded-full bg-[#D97706] border border-white ring-1 ring-[#D97706] shrink-0"
            aria-hidden="true"
          />
          <span>Multi-report corroborated</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-3.5 h-3.5 rounded-sm bg-[#C65B50] border border-white shrink-0"
            aria-hidden="true"
          />
          <span>Operator-verified incident</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="w-3.5 h-3.5 rounded-full shrink-0"
            style={{ backgroundColor: URBAN_PALETTE.unknown }}
            aria-hidden="true"
          />
          <span>Drainage capacity unknown</span>
        </div>
        {showEmergency && (
          <div className="flex items-center gap-2">
            <Hospital className="w-3.5 h-3.5 text-[#176B70] shrink-0" />
            <span>Hospital graph screening</span>
          </div>
        )}
        {showSimulated && (
          <div className="flex items-center gap-2">
            <span
              className="w-3.5 h-3.5 rounded-sm border border-[var(--fg-info)] bg-[var(--fg-info-tint)] shrink-0"
              aria-hidden="true"
            />
            <span className="text-[#5B21B6] font-medium">Simulated overlay (demo)</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ToastNotice({
  message,
  tone = 'info',
  onDismiss,
}: {
  message: string | null;
  tone?: 'info' | 'success' | 'error';
  onDismiss: () => void;
}) {
  if (!message) return null;
  const cls =
    tone === 'error'
      ? 'bg-[#8A2E25] text-white'
      : tone === 'success'
      ? 'bg-[#176B70] text-white'
      : 'bg-[#102A43] text-white';
  return (
    <div
      role="status"
      className={`fixed bottom-20 md:bottom-6 right-4 left-4 md:left-auto md:max-w-md z-50 rounded-xl px-4 py-3 text-sm font-medium shadow-lg flex items-center justify-between gap-3 ${cls}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss message"
        className="p-1 rounded hover:bg-white/15"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
