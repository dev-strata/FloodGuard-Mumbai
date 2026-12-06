'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Train, Users, GitCompare } from 'lucide-react';
import type {
  CitizenFloodReport,
  CrossingComparisonItem,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  TelemetryCondition,
} from '@shared/types';
import { fetchRailStatus, type RailStatusResponse } from '@/lib/api';
import type { SubmittedReportRecord } from '@/lib/citizenStorage';
import { EastWestCrossingMonitor } from '@/components/citizen/EastWestCrossingMonitor';
import CitizenCommunityTab from '@/components/citizen/CitizenCommunityTab';

type LineId = 'western' | 'central' | 'harbour';

const LINE_STATIONS: Record<
  LineId,
  Array<{ name: string; interchange?: string; floodWatch?: boolean }>
> = {
  western: [
    { name: 'Churchgate' },
    { name: 'Mumbai Central' },
    { name: 'Dadar', interchange: 'Dadar W↔C', floodWatch: true },
    { name: 'Bandra', floodWatch: true },
    { name: 'Andheri' },
    { name: 'Borivali' },
  ],
  central: [
    { name: 'CSMT', interchange: 'CSMT C↔H' },
    { name: 'Byculla' },
    { name: 'Dadar', interchange: 'Dadar W↔C', floodWatch: true },
    { name: 'Sion', floodWatch: true },
    { name: 'Kurla', interchange: 'Kurla C↔H', floodWatch: true },
    { name: 'Ghatkopar' },
    { name: 'Thane' },
  ],
  harbour: [
    { name: 'CSMT', interchange: 'CSMT C↔H' },
    { name: 'Wadala Road', floodWatch: true },
    { name: 'Kurla', interchange: 'Kurla C↔H', floodWatch: true },
    { name: 'Chembur' },
    { name: 'Mankhurd' },
    { name: 'Vashi' },
  ],
};

interface CitizenTransitTabProps {
  selectedArea: { id: string; name: string; area: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  crossings: CrossingComparisonItem[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  confirmedReportIds: string[];
  submittedHistory: SubmittedReportRecord[];
  selectedReport: CitizenFloodReport | null;
  onSelectReport: (rep: CitizenFloodReport | null) => void;
  onConfirmObservation: (reportId: string) => Promise<void>;
  onOpenReportModal: () => void;
  onInspectCrossingOnHome: (lat: number, lng: number, edgeId?: string) => void;
  onRouteViaAlternate: (
    origin: { lat: number; lng: number; name: string },
    dest: { lat: number; lng: number; name: string }
  ) => void;
  onNavigateToTravel: () => void;
}

export default function CitizenTransitTab({
  selectedArea,
  userLocation,
  telemetry,
  offlineMode,
  riskGrid,
  hotspots,
  crossings,
  reports,
  publicIncidents,
  confirmedReportIds,
  submittedHistory,
  selectedReport,
  onSelectReport,
  onConfirmObservation,
  onOpenReportModal,
  onInspectCrossingOnHome,
  onRouteViaAlternate,
  onNavigateToTravel,
}: CitizenTransitTabProps) {
  const [subTab, setSubTab] = useState<'rail' | 'crossings' | 'community'>('rail');
  const [selectedLine, setSelectedLine] = useState<LineId>('western');
  const [railData, setRailData] = useState<RailStatusResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchRailStatus()
      .then((res) => {
        if (!cancelled) setRailData(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const corridor = railData?.corridors?.find((c) => c.id === selectedLine);
  const sampleTrains: Array<{
    trainNumber: string;
    trainName: string;
    delayMinutes: number;
    platform: string;
    status: string;
  }> = ((corridor as unknown as { sampleTrains?: Array<{
    trainNumber: string;
    trainName: string;
    delayMinutes: number;
    platform: string;
    status: string;
  }> })?.sampleTrains) ?? [];

  const lineStyles: Record<LineId, { pill: string; dot: string; track: string; label: string }> = {
    western: {
      pill: 'bg-[#2563EB] text-white border-[#2563EB]',
      dot: 'bg-[#2563EB]',
      track: 'border-[#2563EB]/40',
      label: 'Western Line',
    },
    central: {
      pill: 'bg-[#4F46E5] text-white border-[#4F46E5]',
      dot: 'bg-[#4F46E5]',
      track: 'border-[#4F46E5]/40',
      label: 'Central Line',
    },
    harbour: {
      pill: 'bg-amber-600 text-white border-amber-600',
      dot: 'bg-amber-500',
      track: 'border-amber-500/40',
      label: 'Harbour Line',
    },
  };

  return (
    <div className="space-y-4 animate-fade-up">
      {/* 3-Way Cobalt/Indigo Segmented Switcher */}
      <div className="flex justify-center">
        <div className="inline-grid grid-cols-3 w-full sm:w-auto rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-1 shadow-sm text-xs font-semibold">
          {(
            [
              { id: 'rail', label: 'Local Rail', icon: <Train className="w-3.5 h-3.5" /> },
              { id: 'crossings', label: 'Crossings', icon: <GitCompare className="w-3.5 h-3.5" /> },
              { id: 'community', label: 'Community', icon: <Users className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[38px] px-3 sm:px-5 rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {subTab === 'rail' && (
        <div className="space-y-4">
          {/* Line Selector Pills + Live Strip */}
          <section className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {(['western', 'central', 'harbour'] as const).map((lid) => {
                  const active = selectedLine === lid;
                  return (
                    <button
                      key={lid}
                      type="button"
                      onClick={() => setSelectedLine(lid)}
                      className={`min-h-[36px] rounded-full border px-3.5 text-xs font-bold transition-all ${
                        active
                          ? lineStyles[lid].pill
                          : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)]'
                      }`}
                    >
                      {lineStyles[lid].label}
                    </button>
                  );
                })}
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  railData?.live
                    ? 'bg-[#059669]/15 text-[#059669]'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                RAIL: {railData?.live ? 'LIVE (RailCore v1)' : railData?.status || 'BASELINE'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--fg-subtle)] px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Avg Delay:{' '}
                  <strong className="font-mono text-[var(--fg-ink)]">
                    +{corridor?.delayMinutes ?? 0} min
                  </strong>
                </span>
                <span>
                  Sampled Trains:{' '}
                  <strong className="font-mono text-[var(--fg-ink)]">
                    {sampleTrains.length}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={onNavigateToTravel}
                className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:underline"
              >
                <span>Compare Train vs. Road</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>

          {/* Live Running Trains Board */}
          {sampleTrains.length > 0 && (
            <section className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-2.5 shadow-sm">
              <h3 className="font-heading text-xs font-bold uppercase tracking-wider text-[var(--fg-secondary)]">
                Live Running EMUs
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {sampleTrains.map((tr, i) => (
                  <div
                    key={`${tr.trainNumber}-${i}`}
                    className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-[#2563EB]/15 text-[#2563EB] px-2 py-0.5 font-mono font-bold text-[10px]">
                        #{tr.trainNumber}
                      </span>
                      <span className="rounded-full bg-[#059669]/15 text-[#059669] px-2 py-0.5 text-[10px] font-bold">
                        {tr.status}
                      </span>
                    </div>
                    <div className="font-semibold text-[var(--fg-ink)] truncate">{tr.trainName}</div>
                    <div className="text-[11px] text-[var(--fg-secondary)] font-mono">
                      PF {tr.platform} · {tr.delayMinutes > 0 ? `+${tr.delayMinutes}m delay` : 'On Time'}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Vertical m-Indicator Station Line Strip */}
          <section className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3 shadow-sm">
            <h3 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
              {lineStyles[selectedLine].label} · Station Track &amp; Monsoon Alerts
            </h3>
            <div className={`ml-2 pl-5 border-l-2 ${lineStyles[selectedLine].track} space-y-3`}>
              {LINE_STATIONS[selectedLine].map((st) => (
                <div key={st.name} className="relative flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className={`absolute -left-[27px] h-3 w-3 rounded-full border-2 border-white dark:border-[#111827] ${lineStyles[selectedLine].dot}`}
                  />
                  <span className="font-bold text-[var(--fg-ink)]">{st.name}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {st.interchange && (
                      <span className="rounded-full bg-[#EEF2FF] dark:bg-[#1E3A8A]/60 text-[#4F46E5] dark:text-[#93C5FD] px-2 py-0.5 text-[10px] font-bold">
                        {st.interchange}
                      </span>
                    )}
                    {st.floodWatch && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 px-2 py-0.5 text-[10px] font-semibold">
                        <AlertTriangle className="w-3 h-3" /> Track Watch
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'crossings' && (
        <EastWestCrossingMonitor
          crossings={crossings}
          offlineMode={offlineMode}
          onInspectOnMap={onInspectCrossingOnHome}
          onRouteViaAlternate={onRouteViaAlternate}
        />
      )}

      {subTab === 'community' && (
        <CitizenCommunityTab
          selectedArea={selectedArea}
          userLocation={userLocation}
          telemetry={telemetry}
          offlineMode={offlineMode}
          riskGrid={riskGrid}
          hotspots={hotspots}
          reports={reports}
          publicIncidents={publicIncidents}
          confirmedReportIds={confirmedReportIds}
          submittedHistory={submittedHistory}
          selectedReport={selectedReport}
          onSelectReport={onSelectReport}
          onConfirmObservation={onConfirmObservation}
          onOpenReportModal={onOpenReportModal}
        />
      )}
    </div>
  );
}
