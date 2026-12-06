'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  CloudRain,
  Compass,
  LifeBuoy,
  Map as MapIcon,
  MessageSquareWarning,
  Navigation,
  Radio,
  Train,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type {
  CitizenFloodReport,
  CrossingComparisonItem,
  ExplainResponse,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  SimulatedSensorReading,
  TelemetryCondition,
} from '@shared/types';
import type { RescueStateResponse } from '@/lib/api';
import { AnimatedButton } from '@/components/ui/Button';
import { resolveRiskBand } from '@/components/ui/RiskGauge';
import { ProvenanceBadge } from '@/components/ui/Primitives';
import { haversineDistanceKm, type QueuedWebReport, type SubmittedReportRecord } from '@/lib/citizenStorage';

export type CitizenSection = 'home' | 'map' | 'travel' | 'community' | 'alerts' | 'weather' | 'help';

interface CitizenHomeTabProps {
  selectedArea: { id: string; name: string; area: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  crossings?: CrossingComparisonItem[];
  simulatedSensors?: SimulatedSensorReading[];
  rescueState?: RescueStateResponse | null;
  mySosId?: string | null;
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  submittedHistory: SubmittedReportRecord[];
  offlineQueue: QueuedWebReport[];
  explainData: ExplainResponse | null;
  selectedEdgeId: string | null;
  onSelectNeighbourhood: (id: string) => void;
  onLocateMe: () => void;
  onNavigateTab: (tab: CitizenSection) => void;
  onOpenReportModal: () => void;
  onOpenSosModal?: () => void;
  onRouteViaAlternate?: (
    origin: { lat: number; lng: number; name: string },
    dest: { lat: number; lng: number; name: string }
  ) => void;
  onMapInspect: (lat: number, lng: number, edgeId?: string) => void;
  onCloseExplain: () => void;
  onSyncOfflineQueue: () => void;
  onOpenReportDetail: (rep: CitizenFloodReport) => void;
}

export default function CitizenHomeTab({
  selectedArea,
  userLocation,
  telemetry,
  offlineMode,
  hotspots,
  simulatedSensors = [],
  rescueState,
  mySosId,
  onSelectNeighbourhood,
  onLocateMe,
  onNavigateTab,
  onOpenReportModal,
  onOpenSosModal,
}: CitizenHomeTabProps) {
  const prefersReducedMotion = useReducedMotion();
  const refPoint = userLocation || { lat: selectedArea.lat, lng: selectedArea.lng };

  const nearestHotspot = hotspots.reduce<{ spot: HotspotStatus; distKm: number } | null>((best, spot) => {
    const d = haversineDistanceKm(refPoint.lat, refPoint.lng, spot.lat, spot.lng);
    if (!best || d < best.distKm) return { spot, distKm: d };
    return best;
  }, null);

  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';
  const riskBand = resolveRiskBand(nearestHotspot?.spot.riskScore ?? null);

  const mySos =
    (mySosId && rescueState?.sosRequests.find((s) => s.id === mySosId)) ||
    rescueState?.sosRequests[0] ||
    null;
  const activeBroadcast = rescueState?.allSafeBroadcasts?.[0] ?? null;

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: 'easeOut' }}
      className="space-y-4"
    >
      {simulatedSensors.length > 0 && (() => {
        const topSpike = [...simulatedSensors].sort((a, b) => b.depthCm - a.depthCm)[0];
        const critical = topSpike.depthCm > 35;
        return (
          <div
            role="status"
            className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
              critical
                ? 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="w-4 h-4 shrink-0 animate-pulse" />
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider">
                SIMULATED IOT STREAM · DEMO
              </span>
              <span className="font-semibold truncate">
                {topSpike.locationName} ({Math.round(topSpike.depthCm)} cm)
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('map')}
              className="font-semibold underline underline-offset-2 shrink-0"
            >
              Open Map →
            </button>
          </div>
        );
      })()}

      {/* 1. COMPACT WARD BRIEFING HERO CARD */}
      <section className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-secondary)]">
              Ward {selectedArea.ward} · {selectedArea.area}
            </span>
            <ProvenanceBadge status={provenanceStatus} offlineMode={offlineMode} />
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-mono font-bold ${
              (riskBand.clamped ?? 0) >= 70
                ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                : (riskBand.clamped ?? 0) >= 40
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {riskBand.clamped !== null ? `Risk ${riskBand.clamped}/100 · ${riskBand.text}` : 'Risk Baseline'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-heading text-xl font-bold text-[var(--fg-ink)]">
              {selectedArea.name}
            </h1>
            {nearestHotspot?.spot.estimatedDepthCm !== undefined && (
              <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--fg-subtle)] border border-[var(--fg-border)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--fg-ink)]">
                <span>Est. Depth: {nearestHotspot.spot.estimatedDepthCm} cm</span>
                <span className="text-[var(--fg-teal)]">
                  ·{' '}
                  {nearestHotspot.spot.depthSource === 'LIVE_IOT_SENSOR'
                    ? 'Live Sensor'
                    : nearestHotspot.spot.depthSource === 'CROWD_CORROBORATED'
                    ? 'Crowd Verified'
                    : 'Model Estimate'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Select Mumbai neighbourhood"
              value={selectedArea.id}
              onChange={(e) => onSelectNeighbourhood(e.target.value)}
              className="flex-1 sm:w-52 min-h-[42px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)]"
            >
              {MUMBAI_NEIGHBOURHOODS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} ({n.ward})
                </option>
              ))}
            </select>
            <AnimatedButton
              variant="secondary"
              size="sm"
              className="min-h-[42px] shrink-0"
              leftIcon={<Compass className="w-4 h-4" />}
              onClick={onLocateMe}
            >
              GPS
            </AnimatedButton>
          </div>
        </div>

        <details className="text-[11px] text-[var(--fg-secondary)]">
          <summary className="cursor-pointer font-semibold text-[var(--fg-teal)] hover:underline">
            Data Sources &amp; How Routes Are Calculated
          </summary>
          <div className="mt-1.5 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 p-2.5 space-y-1">
            <div>
              <strong>Feeds:</strong> Open-Meteo Rainfall &amp; Tide ({provenanceStatus === 'live' ? 'LIVE' : 'CACHED'}) · TomTom Traffic v5 · RailCore Suburban Rail · BMC Archive
            </div>
            <div>
              <strong>Formula:</strong> Live IoT Sensor &gt; Corroborated Citizen Report &gt; Hydrological Ponding (Rainfall + Tide + Elevation/HAND + Drainage) &gt; BMC Baseline.
            </div>
          </div>
        </details>
      </section>

      {/* 2. AIRTEL-STYLE 4-TILE QUICK ACTIONS GRID */}
      <section className="grid grid-cols-4 gap-2 sm:gap-3">
        {[
          {
            label: 'Report Flood',
            icon: <MessageSquareWarning className="w-5 h-5 text-white" />,
            bg: 'bg-[#0D9488]',
            onClick: onOpenReportModal,
          },
          {
            label: 'Live Map',
            icon: <MapIcon className="w-5 h-5 text-white" />,
            bg: 'bg-[#0C2D48]',
            onClick: () => onNavigateTab('map'),
          },
          {
            label: 'Routes & Rail',
            icon: <Navigation className="w-5 h-5 text-white" />,
            bg: 'bg-indigo-600',
            onClick: () => onNavigateTab('travel'),
          },
          {
            label: 'Rescue SOS',
            icon: <LifeBuoy className="w-5 h-5 text-white" />,
            bg: 'bg-red-600',
            onClick: () => (onOpenSosModal ? onOpenSosModal() : onNavigateTab('alerts')),
          },
        ].map((tile) => (
          <button
            key={tile.label}
            type="button"
            onClick={tile.onClick}
            className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3 flex flex-col items-center justify-center gap-2 text-center shadow-sm hover:border-[var(--fg-teal)] active:scale-95 transition-all"
          >
            <span className={`h-11 w-11 rounded-2xl ${tile.bg} flex items-center justify-center shadow-sm`}>
              {tile.icon}
            </span>
            <span className="text-[11px] font-bold text-[var(--fg-ink)] leading-tight">
              {tile.label}
            </span>
          </button>
        ))}
      </section>

      {/* 3. ACTIVE RESCUE / ALL-SAFE BROADCAST CARD (ONLY WHEN ACTIVE) */}
      {(mySos || activeBroadcast) && (
        <section className="space-y-2.5">
          {activeBroadcast && (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="font-bold">Emergency Zone Cleared — Citizens Safe:</strong>{' '}
                {activeBroadcast.message}
              </div>
              <span className="font-mono text-[10px] font-bold uppercase">
                {activeBroadcast.rescuedCount} Rescued
              </span>
            </div>
          )}
          {mySos && (
            <div className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--fg-ink)]">
                  Active Rescue Tracker · {mySos.citizenName} ({mySos.ward})
                </span>
                <span className="rounded-full bg-[var(--fg-teal-soft)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--fg-teal)]">
                  {mySos.status.replaceAll('_', ' ')}
                </span>
              </div>
              <div className="text-[11px] text-[var(--fg-secondary)]">
                {mySos.assignedVolunteerName
                  ? `Assigned responder: ${mySos.assignedVolunteerName}`
                  : 'Waiting for Civic Zone / Volunteer assignment'}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. COMPACT AT-A-GLANCE 2-CARD SUMMARY STRIP */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab('map')}
          className="text-left rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-1.5 hover:border-[var(--fg-teal)] transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-ink)]">
            <span className="inline-flex items-center gap-1.5">
              <MapIcon className="w-4 h-4 text-[#0D9488]" />
              Nearest Monitored Corridor
            </span>
            <span className="text-[var(--fg-teal)]">Open Map →</span>
          </div>
          <div className="text-sm font-semibold text-[var(--fg-ink)] truncate">
            {nearestHotspot ? nearestHotspot.spot.name : 'Greater Mumbai Network'}
          </div>
          <div className="text-[11px] text-[var(--fg-secondary)]">
            {nearestHotspot
              ? `${nearestHotspot.distKm.toFixed(1)} km away · Score ${Math.round(nearestHotspot.spot.riskScore)}/100`
              : 'Tap to inspect live flood layers & crossings'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('weather')}
          className="text-left rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-1.5 hover:border-[var(--fg-teal)] transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-ink)]">
            <span className="inline-flex items-center gap-1.5">
              <CloudRain className="w-4 h-4 text-[#0D9488]" />
              Rain &amp; Transit Context
            </span>
            <span className="text-[var(--fg-teal)] inline-flex items-center gap-1">
              <Train className="w-3.5 h-3.5" /> Weather / Travel →
            </span>
          </div>
          <div className="text-sm font-mono font-bold text-[var(--fg-ink)]">
            {telemetry?.rainfallAvailable && telemetry.rainfallMmHr !== null
              ? `${telemetry.rainfallMmHr.toFixed(1)} mm/hr rain`
              : 'Monitoring Open-Meteo'}
          </div>
          <div className="text-[11px] text-[var(--fg-secondary)]">
            {telemetry?.tideHeightM !== null && telemetry?.tideHeightM !== undefined
              ? `Coastal tide ${telemetry.tideHeightM.toFixed(2)} m · Check Rail & Road`
              : 'Tap for 6-hour sky forecast & tide window'}
          </div>
        </button>
      </section>
    </motion.div>
  );
}
