'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CloudRain,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  InAppNotificationItem,
  PublicIncidentSummary,
  TelemetryCondition,
} from '@shared/types';
import { updateNotificationPreferences } from '@/lib/api';
import { AnimatedButton } from '@/components/ui/Button';
import {
  Disclosure,
  EmptyState,
  ProvenanceBadge,
  StatusBadge,
  evidenceToBadgeTone,
} from '@/components/ui/Primitives';
import {
  formatRelativeIstTime,
  type CitizenPreferences,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';
import { getLabelEntry } from '@/lib/labels';

interface CitizenAlertsTabProps {
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  submittedHistory: SubmittedReportRecord[];
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
  onNavigateNotification?: (item: InAppNotificationItem) => void;
}

type AlertCategoryTab = 'all' | 'operator' | 'forecasts' | 'community' | 'my_reports';

function isDirectiveText(text: string): boolean {
  return /close\s|barricade|tidal lock active|immediately/i.test(text);
}

export default function CitizenAlertsTab({
  telemetry,
  offlineMode,
  hotspots,
  reports,
  publicIncidents,
  submittedHistory,
  prefs,
  onUpdatePrefs,
}: CitizenAlertsTabProps) {
  const [activeCat, setActiveCat] = useState<AlertCategoryTab>('all');
  const [savingPrefs, setSavingPrefs] = useState(false);

  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';

  const forecastAlerts = useMemo(() => {
    return hotspots
      .filter((h) => h.riskScore >= 45 || h.tidalLockActive)
      .map((h) => ({
        id: `forecast-${h.id}`,
        category: 'forecasts' as const,
        source: isDirectiveText(h.recommendedAction || '')
          ? 'Simulated recommendation (not an official order)'
          : 'Modelled Forecast Screening',
        title: h.name,
        ward: h.ward,
        description: h.recommendedAction || `Modelled risk index ${Math.round(h.riskScore)}/100.`,
        severityTone: (h.riskScore >= 75 ? 'danger' : 'warning') as 'danger' | 'warning',
        timestamp: telemetry?.updatedAt,
      }));
  }, [hotspots, telemetry]);

  const operatorAlerts = useMemo(() => {
    return publicIncidents.map((inc) => ({
      id: `op-${inc.id}`,
      category: 'operator' as const,
      source: 'Operator-Reviewed Incident Advisory',
      title: inc.title,
      ward: inc.ward,
      description: inc.locationName,
      severityTone: (inc.severity === 'high' || inc.severity === 'severe' ? 'danger' : 'warning') as 'danger' | 'warning',
      timestamp: inc.updatedAt,
    }));
  }, [publicIncidents]);

  const communityAlerts = useMemo(() => {
    return reports
      .filter((r) => r.evidenceStatus === 'corroborated' || r.evidenceStatus === 'verified')
      .map((r) => ({
        id: `comm-${r.id}`,
        category: 'community' as const,
        source: 'Community Situation Update',
        title: r.locationName,
        ward: r.ward || 'Mumbai',
        description: r.description || getLabelEntry(r.hazardType).label,
        severityTone: evidenceToBadgeTone(r.evidenceStatus),
        timestamp: r.createdAt,
      }));
  }, [reports]);

  const myReportAlerts = useMemo(() => {
    return submittedHistory.map((s) => ({
      id: `my-${s.clientReportId}`,
      category: 'my_reports' as const,
      source: 'Personal Report Status Update',
      title: s.locationName,
      ward: 'Submitted',
      description: `Status: ${getLabelEntry(s.evidenceStatus).label}`,
      severityTone:
        s.evidenceStatus === 'queued_offline'
          ? ('offline' as const)
          : evidenceToBadgeTone(s.evidenceStatus),
      timestamp: s.submittedAt,
    }));
  }, [submittedHistory]);

  const allItems = useMemo(
    () => [...operatorAlerts, ...forecastAlerts, ...communityAlerts, ...myReportAlerts],
    [operatorAlerts, forecastAlerts, communityAlerts, myReportAlerts]
  );

  const visibleItems =
    activeCat === 'all'
      ? allItems
      : activeCat === 'operator'
        ? operatorAlerts
        : activeCat === 'forecasts'
          ? forecastAlerts
          : activeCat === 'community'
            ? communityAlerts
            : myReportAlerts;

  const uniqueWards = useMemo(
    () => Array.from(new Set(MUMBAI_NEIGHBOURHOODS.map((n) => n.ward))).slice(0, 10),
    []
  );

  const toggleWard = async (ward: string) => {
    const exists = prefs.alertWatchWards.includes(ward);
    const nextWards = exists
      ? prefs.alertWatchWards.filter((w) => w !== ward)
      : [...prefs.alertWatchWards, ward];
    const nextPrefs = { ...prefs, alertWatchWards: nextWards };
    onUpdatePrefs(nextPrefs);
    if (!offlineMode) {
      setSavingPrefs(true);
      try {
        await updateNotificationPreferences({
          subscribedWards: nextWards,
          notificationsEnabled: nextPrefs.enableAdvisoryBanners || nextPrefs.enableCommunityUpdates,
        });
      } catch {
        // Local preferences remain saved
      } finally {
        setSavingPrefs(false);
      }
    }
  };

  const renderWardPreferences = () => (
    <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
          Ward Subscriptions
        </h2>
        {savingPrefs && (
          <span className="text-[11px] text-[var(--fg-secondary)]">Saving...</span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {uniqueWards.map((ward) => {
          const pressed = prefs.alertWatchWards.includes(ward);
          return (
            <button
              key={ward}
              type="button"
              aria-pressed={pressed}
              onClick={() => toggleWard(ward)}
              className={`min-h-[36px] px-2.5 rounded-md border text-xs font-semibold transition-colors ${
                pressed
                  ? 'border-[var(--fg-teal)] bg-[var(--fg-teal-soft)] text-[var(--fg-ink)]'
                  : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
              }`}
            >
              {ward}
            </button>
          );
        })}
      </div>

      {prefs.alertWatchWards.length === 0 && (
        <p className="text-xs text-[var(--fg-secondary)]">
          No wards selected. Tap a ward above to watch local advisories.
        </p>
      )}

      <div className="space-y-2 border-t border-[var(--fg-border)] pt-3 text-xs">
        <label className="flex items-center gap-2.5 min-h-[36px] cursor-pointer text-[var(--fg-ink)]">
          <input
            type="checkbox"
            checked={prefs.enableAdvisoryBanners}
            onChange={(e) =>
              onUpdatePrefs({ ...prefs, enableAdvisoryBanners: e.target.checked })
            }
            className="h-4 w-4 rounded accent-[var(--fg-teal)]"
          />
          <span>Verified ward incident advisories</span>
        </label>

        <label className="flex items-center gap-2.5 min-h-[36px] cursor-pointer text-[var(--fg-ink)]">
          <input
            type="checkbox"
            checked={prefs.enableCommunityUpdates}
            onChange={(e) =>
              onUpdatePrefs({ ...prefs, enableCommunityUpdates: e.target.checked })
            }
            className="h-4 w-4 rounded accent-[var(--fg-teal)]"
          />
          <span>Personal report status updates</span>
        </label>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Slim Official Feed Notice */}
      <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-4 py-2.5 text-xs text-[var(--fg-secondary)] flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[var(--fg-amber)] shrink-0" />
          <span>No official BMC or IMD feed connected. FloodGuard is not an official alert system.</span>
        </span>
        <a
          href="tel:1916"
          className="font-semibold text-[var(--fg-teal)] hover:underline"
        >
          Verify via BMC 1916
        </a>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column (2/3) */}
        <div className="lg:col-span-8 space-y-4">
          <div
            role="tablist"
            aria-label="Alert categories"
            className="flex flex-wrap gap-2"
          >
            {(
              [
                { id: 'all', label: 'All', badge: allItems.length },
                {
                  id: 'operator',
                  label: 'Operator',
                  badge: operatorAlerts.length,
                  icon: <ShieldAlert className="h-3.5 w-3.5" />,
                },
                {
                  id: 'forecasts',
                  label: 'Forecasts',
                  badge: forecastAlerts.length,
                  icon: <CloudRain className="h-3.5 w-3.5" />,
                },
                {
                  id: 'community',
                  label: 'Community',
                  badge: communityAlerts.length,
                  icon: <Users className="h-3.5 w-3.5" />,
                },
                {
                  id: 'my_reports',
                  label: 'My Reports',
                  badge: myReportAlerts.length,
                  icon: <Bell className="h-3.5 w-3.5" />,
                },
              ] as Array<{
                id: AlertCategoryTab;
                label: string;
                badge: number;
                icon?: React.ReactNode;
              }>
            ).map((item) => {
              const active = activeCat === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCat(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap border transition-colors ${
                    active
                      ? 'bg-[#0E6D70] text-white border-[#0E6D70] shadow-sm'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 dark:bg-[var(--fg-surface)] dark:text-[var(--fg-ink)] dark:border-[var(--fg-border)]'
                  }`}
                >
                  {item.icon && <span className="hidden sm:inline-flex">{item.icon}</span>}
                  <span>{item.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono leading-none ${
                      active
                        ? 'bg-white/20 text-white'
                        : item.badge > 0
                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-200'
                        : 'bg-slate-100 text-slate-600 dark:bg-[var(--fg-subtle)] dark:text-[var(--fg-secondary)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Mobile Ward Subscriptions Disclosure */}
          <div className="lg:hidden">
            <Disclosure title={`Ward Subscriptions (${prefs.alertWatchWards.length} selected)`}>
              {renderWardPreferences()}
            </Disclosure>
          </div>

          {visibleItems.length === 0 ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title="No active advisories in this category."
              description="Check BMC 1916 or IMD for official municipal warnings."
            />
          ) : (
            <div className="space-y-3">
              {visibleItems.map((item) => (
                <article
                  key={item.id}
                  className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[var(--fg-secondary)]">
                      {item.source}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge tone={item.severityTone} />
                      <ProvenanceBadge
                        status={item.category === 'forecasts' && offlineMode ? 'offline' : provenanceStatus}
                        offlineMode={offlineMode}
                      />
                    </div>
                  </div>

                  <h3 className="text-sm font-bold text-[var(--fg-ink)]">{item.title}</h3>
                  <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">{item.description}</p>

                  <div className="flex items-center justify-between text-[11px] text-[var(--fg-secondary)] pt-1">
                    <span>Ward {item.ward}</span>
                    <span>{formatRelativeIstTime(item.timestamp)}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>

        {/* Right Column (1/3) on Desktop */}
        <aside className="hidden lg:block lg:col-span-4 sticky top-20">
          {renderWardPreferences()}
        </aside>
      </div>
    </div>
  );
}
