'use client';

import React, { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  CloudRain,
  Compass,
  Info,
  Layers,
  MapPin,
  MessageSquareWarning,
  Navigation,
  Radio,
  RefreshCw,
  ShieldAlert,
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
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import { AnimatedButton } from '@/components/ui/Button';
import { RiskGauge, resolveRiskBand } from '@/components/ui/RiskGauge';
import { TideLockAdvisor } from '@/components/citizen/TideLockAdvisor';
import { EastWestCrossingMonitor } from '@/components/citizen/EastWestCrossingMonitor';
import {
  Disclosure,
  EmptyState,
  MapLegendPanel,
  Popover,
  ProvenanceBadge,
  StatusBadge,
  evidenceToBadgeTone,
} from '@/components/ui/Primitives';
import { formatRelativeIstTime, haversineDistanceKm, type QueuedWebReport, type SubmittedReportRecord } from '@/lib/citizenStorage';
import { getLabelEntry } from '@/lib/labels';

export type CitizenSection = 'home' | 'travel' | 'community' | 'alerts' | 'weather' | 'help';

interface CitizenHomeTabProps {
  selectedArea: { id: string; name: string; area: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  crossings?: CrossingComparisonItem[];
  simulatedSensors?: SimulatedSensorReading[];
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
  riskGrid,
  hotspots,
  crossings = [],
  simulatedSensors = [],
  reports,
  publicIncidents,
  submittedHistory,
  offlineQueue,
  explainData,
  selectedEdgeId,
  onSelectNeighbourhood,
  onLocateMe,
  onNavigateTab,
  onOpenReportModal,
  onRouteViaAlternate,
  onMapInspect,
  onCloseExplain,
  onSyncOfflineQueue,
  onOpenReportDetail,
}: CitizenHomeTabProps) {
  const prefersReducedMotion = useReducedMotion();
  const [layerVisibility, setLayerVisibility] = useState<MapLayerVisibility>(DEFAULT_LAYER_VISIBILITY);
  const [mapCenterOverride, setMapCenterOverride] = useState<{ lat: number; lng: number; zoom?: number } | null>(null);

  const refPoint = userLocation || { lat: selectedArea.lat, lng: selectedArea.lng };

  const nearestHotspot = hotspots.reduce<{ spot: HotspotStatus; distKm: number } | null>((best, spot) => {
    const d = haversineDistanceKm(refPoint.lat, refPoint.lng, spot.lat, spot.lng);
    if (!best || d < best.distKm) return { spot, distKm: d };
    return best;
  }, null);

  const nearbyReports = reports
    .map((rep) => ({
      rep,
      distKm: haversineDistanceKm(refPoint.lat, refPoint.lng, rep.lat, rep.lng),
    }))
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, 6);

  const corroboratedCount = reports.filter((r) => r.evidenceStatus === 'corroborated').length;
  const verifiedCount = reports.filter((r) => r.evidenceStatus === 'verified').length;
  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';
  const riskBand = resolveRiskBand(nearestHotspot?.spot.riskScore ?? null);
  const dataQualityLevel = (telemetry?.dataQualityLevel || 'low').toUpperCase();

  const toggleLayer = (key: keyof MapLayerVisibility) => {
    setLayerVisibility((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2, ease: 'easeOut' }}
      className="space-y-5"
    >
      {simulatedSensors.length > 0 && (() => {
        const topSpike = [...simulatedSensors].sort((a, b) => b.depthCm - a.depthCm)[0];
        const critical = topSpike.depthCm > 35;
        return (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs ${
              critical
                ? 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    critical ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    critical ? 'bg-red-600' : 'bg-amber-500'
                  }`}
                />
              </span>
              <Radio className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider mr-2">
                  SIMULATED IOT STREAM · DEMO
                </span>
                <span className="font-semibold">
                  {topSpike.locationName} ({Math.round(topSpike.depthCm)} cm)
                </span>
                {simulatedSensors.length > 1 && (
                  <span className="ml-1.5 opacity-80">
                    +{simulatedSensors.length - 1} more
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                document
                  .getElementById('citizen-east-west-crossings')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80"
            >
              East–West Crossings →
            </button>
          </div>
        );
      })()}

      {/* 1. HERO CARD */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-secondary)]">
                {selectedArea.area} • Ward {selectedArea.ward}
              </span>
              <ProvenanceBadge status={provenanceStatus} offlineMode={offlineMode} />
            </div>
            <h1 className="font-heading text-xl font-bold text-[var(--fg-ink)]">
              {selectedArea.name} Flood Briefing
            </h1>
            <p className="text-xs text-[var(--fg-secondary)] flex flex-wrap items-center gap-2">
              <span>
                {nearestHotspot
                  ? `Nearest monitored corridor: ${nearestHotspot.spot.name} (${nearestHotspot.distKm.toFixed(1)} km)`
                  : 'Nearest monitored corridor: Unavailable'}
              </span>
              {nearestHotspot?.spot.estimatedDepthCm !== undefined && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fg-subtle)] border border-[var(--fg-border)] px-2 py-0.5 text-[10px] font-semibold text-[var(--fg-ink)]">
                  <span>Est. Depth: {nearestHotspot.spot.estimatedDepthCm} cm</span>
                  <span className="text-[var(--fg-teal)]">
                    ·{' '}
                    {nearestHotspot.spot.depthSource === 'LIVE_IOT_SENSOR'
                      ? 'Live Sensor'
                      : nearestHotspot.spot.depthSource === 'CROWD_CORROBORATED'
                      ? 'Crowd Verified'
                      : 'Model Estimate'}
                  </span>
                </span>
              )}
            </p>
            <details className="text-[11px] text-[var(--fg-secondary)] pt-1">
              <summary className="cursor-pointer font-semibold text-[var(--fg-teal)] hover:underline">
                Data Sources &amp; How Routes Are Calculated
              </summary>
              <div className="mt-1.5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 p-2.5 space-y-1">
                <div>
                  <strong>Feeds:</strong> Open-Meteo Rainfall &amp; Tide ({provenanceStatus === 'live' ? 'LIVE' : 'CACHED'}) · TomTom Traffic v5 (CACHED) · RailCore Suburban Rail (CACHED) · BMC Chronic Flood Archive (BASELINE)
                </div>
                <div>
                  <strong>Depth &amp; Route Formula:</strong> Live IoT Sensor &gt; Corroborated Citizen Report &gt; Hydrological Ponding (Rainfall mm/hr + Tide m + Elevation/HAND + Drainage) &gt; BMC Baseline.
                </div>
              </div>
            </details>
          </div>

          <div className="w-full md:w-auto flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
            <select
              aria-label="Select Mumbai neighbourhood"
              value={selectedArea.id}
              onChange={(e) => {
                onSelectNeighbourhood(e.target.value);
                setMapCenterOverride(null);
              }}
              className="w-full md:w-auto min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
            >
              {MUMBAI_NEIGHBOURHOODS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} ({n.ward})
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 gap-2 md:contents">
              <AnimatedButton
                variant="secondary"
                size="sm"
                className="w-full justify-center md:w-auto"
                leftIcon={<Compass className="w-4 h-4" />}
                onClick={onLocateMe}
              >
                Use GPS
              </AnimatedButton>

              <Popover
                align="right"
                trigger={({ open, toggle, ref }) => (
                  <button
                    ref={ref}
                    type="button"
                    aria-expanded={open}
                    onClick={toggle}
                    className="w-full justify-center md:w-auto min-h-[44px] inline-flex items-center gap-1.5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-border)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
                  >
                    <span>Data quality: {dataQualityLevel}</span>
                    <Info className="w-3.5 h-3.5 text-[var(--fg-teal)]" />
                  </button>
                )}
              >
              <div className="space-y-3 text-xs">
                <div className="font-semibold text-[var(--fg-ink)]">
                  Data Quality: {dataQualityLevel}
                </div>
                {telemetry?.missingInputs && telemetry.missingInputs.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-medium text-[var(--fg-secondary)]">Missing or unmeasured inputs:</div>
                    <ul className="space-y-1 pl-3 list-disc text-[11px] text-[var(--fg-secondary)]">
                      {telemetry.missingInputs.map((m) => (
                        <li key={m}>{getLabelEntry(m).label}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="text-[11px] text-[var(--fg-secondary)]">
                  Source: {getLabelEntry(provenanceStatus).description}
                </div>
                <Disclosure title="How scoring works">
                  Heuristic index (0 to 100) combining gridded rainfall, coastal sea-level context, terrain elevation, and road structure class. Not a flood probability or measured water depth.
                </Disclosure>
              </div>
            </Popover>
            </div>
          </div>
        </div>

        {/* 2. RISK GAUGE */}
        <div className="pt-2 border-t border-[var(--fg-border)]">
          <RiskGauge
            score={nearestHotspot?.spot.riskScore ?? null}
            label="Nearest Arterial Modelled Risk"
            unavailableReason="No monitored corridor score available for this location."
            size="md"
          />
        </div>

        {/* 3. METRIC ROW (one tonal row, no nested bordered boxes) */}
        <div className="rounded-md bg-[var(--fg-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--fg-border)]">
          <div className="p-3 space-y-0.5">
            <div className="text-[11px] font-semibold text-[var(--fg-secondary)]">Modelled risk</div>
            <div className="font-mono tabular-nums text-sm font-bold text-[var(--fg-ink)]">
              {riskBand.clamped !== null ? `${riskBand.clamped}/100 (${riskBand.text})` : 'Unavailable'}
            </div>
          </div>

          <div className="p-3 space-y-0.5">
            <div className="text-[11px] font-semibold text-[var(--fg-secondary)]">Mumbai rainfall now and next 6h</div>
            <div className="font-mono tabular-nums text-sm font-bold text-[var(--fg-ink)]">
              {telemetry?.rainfallAvailable && telemetry.rainfall1hMm !== null && telemetry.forecastNext6hMm !== null
                ? `${telemetry.rainfall1hMm.toFixed(1)} mm/h, +${telemetry.forecastNext6hMm.toFixed(1)} mm`
                : 'Rainfall data unavailable'}
            </div>
            {(!telemetry?.rainfallAvailable || telemetry.rainfall1hMm === null) && (
              <div className="text-[11px] text-[var(--fg-secondary)]">
                {telemetry?.weather?.error || 'Upstream weather feed unavailable'}
              </div>
            )}
          </div>

          <div className="p-3 space-y-0.5">
            <div className="text-[11px] font-semibold text-[var(--fg-secondary)]">Active citizen reports</div>
            <div className="font-mono tabular-nums text-sm font-bold text-[var(--fg-ink)]">
              {reports.length} active
            </div>
            <div className="text-[11px] text-[var(--fg-secondary)]">
              {corroboratedCount} corroborated, {verifiedCount} operator verified
            </div>
          </div>

          <div className="p-3 space-y-0.5">
            <div className="text-[11px] font-semibold text-[var(--fg-secondary)]">Update freshness</div>
            <div className="font-mono tabular-nums text-sm font-bold text-[var(--fg-ink)]">
              {getLabelEntry(provenanceStatus).label}
            </div>
            <div className="text-[11px] text-[var(--fg-secondary)]">
              {formatRelativeIstTime(telemetry?.provenance?.dataTimestamp || telemetry?.updatedAt)}
            </div>
          </div>
        </div>
      </section>

      {/* 4. MUMBAI WEATHER SUMMARY (compact card) */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CloudRain className="w-4 h-4 text-[var(--fg-teal)]" />
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Mumbai Weather Summary
            </h2>
            <ProvenanceBadge status={provenanceStatus} offlineMode={offlineMode} />
          </div>
          <p className="text-xs text-[var(--fg-secondary)]">
            {telemetry?.rainfallAvailable && telemetry.rainfallMmHr !== null
              ? `Current rainfall: ${telemetry.rainfallMmHr.toFixed(1)} mm/h. Next 6h forecast: ${telemetry.forecastNext6hMm !== null ? `${telemetry.forecastNext6hMm.toFixed(1)} mm` : 'Unavailable'}.`
              : telemetry?.weather?.error || 'Rainfall data unavailable.'}
          </p>
        </div>

        <AnimatedButton
          variant="secondary"
          size="sm"
          trailingArrow
          onClick={() => onNavigateTab('weather')}
        >
          View full weather
        </AnimatedButton>
      </section>

      {/* 5. TIDE-LOCK AND DEPARTURE STRIP */}
      <TideLockAdvisor telemetry={telemetry} offlineMode={offlineMode} />

      {/* 6. EAST-WEST CROSSING MONITOR */}
      <div id="citizen-east-west-crossings">
        <EastWestCrossingMonitor
          crossings={crossings}
          offlineMode={offlineMode}
          onInspectOnMap={(lat, lng, edgeId) => {
            setMapCenterOverride({ lat, lng, zoom: 14 });
            onMapInspect(lat, lng, edgeId);
          }}
          onRouteViaAlternate={onRouteViaAlternate}
        />
      </div>

      {/* 7. QUICK ACTIONS ROW */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <AnimatedButton variant="secondary" size="md" leftIcon={<Navigation className="w-4 h-4" />} onClick={() => onNavigateTab('travel')}>
          Plan a Journey
        </AnimatedButton>
        <AnimatedButton variant="primary" size="md" leftIcon={<MessageSquareWarning className="w-4 h-4" />} onClick={onOpenReportModal}>
          Report Waterlogging
        </AnimatedButton>
        <AnimatedButton variant="secondary" size="md" leftIcon={<MapPin className="w-4 h-4" />} onClick={() => onNavigateTab('community')}>
          View Nearby Reports
        </AnimatedButton>
        <AnimatedButton variant="secondary" size="md" leftIcon={<ShieldAlert className="w-4 h-4" />} onClick={() => onNavigateTab('help')}>
          Safety and Help
        </AnimatedButton>
      </div>

      {/* NEIGHBOURHOOD FLOOD MAP */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[var(--fg-teal)]" />
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Neighbourhood Flood Map
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:flex sm:flex-wrap sm:gap-1.5">
            {(
              [
                ['modelledRisk', 'Modelled Risk'],
                ['reports', 'Citizen Reports'],
                ['unknownCoverage', 'Unknown Drainage'],
                ['verifiedIncidents', 'Verified Incidents'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleLayer(key)}
                className={`min-h-[36px] px-2.5 rounded-md border text-xs font-semibold transition-colors ${
                  layerVisibility[key]
                    ? 'border-[var(--fg-teal)] bg-[var(--fg-teal-soft)] text-[var(--fg-ink)]'
                    : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[340px] sm:h-[420px] rounded-md overflow-hidden border border-[var(--fg-border)]">
          <MapCanvas
            role="citizen"
            riskGrid={riskGrid}
            hotspots={hotspots}
            reports={reports}
            publicIncidents={publicIncidents}
            sensors={simulatedSensors}
            routeResult={null}
            isolation={null}
            pickMode={null}
            originCoord={null}
            destCoord={null}
            userLocation={userLocation}
            selectedEdgeId={selectedEdgeId}
            visibleLayers={{
              ...layerVisibility,
              simulated: layerVisibility.simulated || simulatedSensors.length > 0,
            }}
            onMapClick={onMapInspect}
          />
        </div>

        {explainData && <ExplainPopup data={explainData} onClose={onCloseExplain} />}
        <MapLegendPanel />
      </section>

      {/* NEARBY OBSERVATIONS */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
        <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
          Nearby Observations
        </h2>
        {nearbyReports.length === 0 ? (
          <EmptyState
            icon={<MapPin className="w-5 h-5" />}
            title="No active observations in the current 3-hour window."
            description="Unknown street conditions should still be approached cautiously."
          />
        ) : (
          <div className="divide-y divide-[var(--fg-border)]">
            {nearbyReports.map(({ rep, distKm }) => (
              <div key={rep.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-sm font-semibold text-[var(--fg-ink)] truncate">{rep.locationName}</div>
                  <div className="text-xs text-[var(--fg-secondary)]">
                    {getLabelEntry(rep.hazardType).label} • {distKm.toFixed(1)} km • {formatRelativeIstTime(rep.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge tone={evidenceToBadgeTone(rep.evidenceStatus)} />
                  <AnimatedButton size="sm" variant="ghost" onClick={() => onOpenReportDetail(rep)}>
                    Inspect
                  </AnimatedButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* LOCAL ADVISORIES (slim banner) */}
      <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-4 py-3 text-xs text-[var(--fg-secondary)] flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-[var(--fg-amber)] shrink-0" />
        <span>
          No official BMC or IMD feed connected. Verify municipal alerts via BMC 1916.
        </span>
      </div>

      {/* MY REPORT TRACKING & OFFLINE QUEUE */}
      {(submittedHistory.length > 0 || offlineQueue.length > 0) && (
        <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              My Report Tracking
            </h2>
            {offlineQueue.length > 0 && !offlineMode && (
              <AnimatedButton size="sm" variant="secondary" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onSyncOfflineQueue}>
                Sync {offlineQueue.length} queued
              </AnimatedButton>
            )}
          </div>
          <div className="divide-y divide-[var(--fg-border)] text-xs">
            {submittedHistory.slice(0, 5).map((item) => (
              <div key={item.clientReportId} className="py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--fg-ink)] truncate">{item.locationName}</span>
                {item.evidenceStatus === 'queued_offline' ? (
                  <StatusBadge tone="offline" label="QUEUED OFFLINE" />
                ) : (
                  <StatusBadge tone={evidenceToBadgeTone(item.evidenceStatus)} />
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </motion.div>
  );
}
