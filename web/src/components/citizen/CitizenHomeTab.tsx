'use client';

import React, { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Compass,
  Layers,
  LifeBuoy,
  Map as MapIcon,
  MessageSquareWarning,
  Navigation,
  PlusCircle,
  Radio,
  ShieldCheck,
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
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import { AnimatedButton } from '@/components/ui/Button';
import { resolveRiskBand } from '@/components/ui/RiskGauge';
import { MapLegendPanel, ProvenanceBadge } from '@/components/ui/Primitives';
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
  riskGrid,
  hotspots,
  simulatedSensors = [],
  rescueState,
  mySosId,
  reports,
  publicIncidents,
  explainData,
  selectedEdgeId,
  onSelectNeighbourhood,
  onLocateMe,
  onNavigateTab,
  onOpenReportModal,
  onMapInspect,
  onCloseExplain,
}: CitizenHomeTabProps) {
  const prefersReducedMotion = useReducedMotion();
  const [layerVisibility, setLayerVisibility] = useState<MapLayerVisibility>(DEFAULT_LAYER_VISIBILITY);
  const [legendOpen, setLegendOpen] = useState(false);
  const [mapFocusTarget, setMapFocusTarget] = useState<{ lat: number; lng: number; zoom?: number } | null>(null);
  const [focusedSensor, setFocusedSensor] = useState<{
    lat: number;
    lng: number;
    name: string;
    depthCm: number;
    ward?: string;
    floodStage: string;
  } | null>(null);

  const refPoint = userLocation || { lat: selectedArea.lat, lng: selectedArea.lng };

  const nearestHotspot = hotspots.reduce<{ spot: HotspotStatus; distKm: number } | null>((best, spot) => {
    const d = haversineDistanceKm(refPoint.lat, refPoint.lng, spot.lat, spot.lng);
    if (!best || d < best.distKm) return { spot, distKm: d };
    return best;
  }, null);

  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';
  const riskBand = resolveRiskBand(nearestHotspot?.spot.riskScore ?? null);

  const mySos =
    (mySosId && rescueState?.sosRequests.find((s) => s.id === mySosId)) || null;
  const activeDangerZones = (rescueState?.emergencyZones ?? []).filter((z) => z.status === 'ACTIVE');
  const activeBroadcast = rescueState?.allSafeBroadcasts?.[0] ?? null;

  const toggleLayer = (key: keyof MapLayerVisibility) => {
    setLayerVisibility((prev) => ({ ...prev, [key]: !prev[key] }));
  };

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
        const floodStage =
          topSpike.depthCm >= 60
            ? 'Severe Surge (Avoid Corridor)'
            : topSpike.depthCm >= 35
            ? 'Critical Waterlogging'
            : 'Elevated Runoff Watch';
        const handleFocusSensor = () => {
          setMapFocusTarget({ lat: topSpike.lat, lng: topSpike.lng, zoom: 15.2 });
          setFocusedSensor({
            lat: topSpike.lat,
            lng: topSpike.lng,
            name: topSpike.locationName,
            depthCm: topSpike.depthCm,
            floodStage,
          });
          onMapInspect(topSpike.lat, topSpike.lng);
          const el = document.getElementById('citizen-home-map-card');
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        };
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={handleFocusSensor}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') handleFocusSensor();
            }}
            className={`cursor-pointer rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs transition-all hover:shadow-md ${
              critical
                ? 'border-[#E11D48]/40 bg-[#E11D48]/10 text-[#9F1239] dark:text-rose-200'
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
            <span className="font-semibold underline underline-offset-2 shrink-0">
              Focus Sensor on Map →
            </span>
          </div>
        );
      })()}

      {/* 1. COMPACT WARD BRIEFING HEADER CARD */}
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
                ? 'bg-[#E11D48]/15 text-[#E11D48]'
                : (riskBand.clamped ?? 0) >= 40
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-[#059669]/15 text-[#059669]'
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
                <span className="text-[#2563EB] dark:text-[#60A5FA]">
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
          <summary className="cursor-pointer font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline">
            Data Sources &amp; Formula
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

      {/* 2. 4 CRISP QUICK ACTION TILES */}
      <section className="grid grid-cols-4 gap-2 sm:gap-3">
        {[
          {
            label: 'Request Rescue',
            icon: <LifeBuoy className="w-5 h-5 text-white" />,
            bg: 'bg-[#E11D48]',
            onClick: () => onNavigateTab('alerts'),
          },
          {
            label: 'Report Flood',
            icon: <MessageSquareWarning className="w-5 h-5 text-white" />,
            bg: 'bg-[#2563EB]',
            onClick: onOpenReportModal,
          },
          {
            label: 'Local Rail',
            icon: <Train className="w-5 h-5 text-white" />,
            bg: 'bg-[#4F46E5]',
            onClick: () => onNavigateTab('map'),
          },
          {
            label: 'Plan Route',
            icon: <Navigation className="w-5 h-5 text-white" />,
            bg: 'bg-[#0F172A]',
            onClick: () => onNavigateTab('travel'),
          },
        ].map((tile) => (
          <button
            key={tile.label}
            type="button"
            onClick={tile.onClick}
            className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3 flex flex-col items-center justify-center gap-2 text-center shadow-sm hover:border-[#2563EB] active:scale-95 transition-all"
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

      {/* 3. LIVE RESCUE / VOLUNTEER CONFIRMED BANNER */}
      {(mySos || activeBroadcast) && (
        <section className="space-y-2.5">
          {activeBroadcast && (
            <div className="rounded-2xl border border-[#059669]/40 bg-[#059669]/10 px-4 py-3 text-xs text-[#065F46] dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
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
            <div className="rounded-2xl border border-[#2563EB]/30 bg-[var(--fg-surface)] p-4 text-xs space-y-2 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[var(--fg-ink)] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                  Active Rescue · {mySos.citizenName} ({mySos.ward})
                </span>
                <span className="rounded-full bg-[#EFF6FF] dark:bg-[#1E3A8A]/60 px-2.5 py-0.5 text-[10px] font-bold text-[#2563EB] dark:text-[#93C5FD]">
                  {mySos.status.replaceAll('_', ' ')}
                </span>
              </div>
              {mySos.assignedVolunteerName ? (
                <div className="text-[11px] font-semibold text-[#059669]">
                  Volunteer Confirmed: {mySos.assignedVolunteerName}
                  {mySos.assignedVolunteerSpecialty ? ` (${mySos.assignedVolunteerSpecialty})` : ''}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--fg-secondary)]">
                  Awaiting Emergency Tactical Dispatch assignment ·{' '}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('alerts')}
                    className="font-semibold text-[#2563EB] underline"
                  >
                    Open Rescue Hub →
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 4. LARGE INTERACTIVE MUMBAI FLOOD MAP (ZERO OVERLAP) */}
      <section
        id="citizen-home-map-card"
        className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapIcon className="w-4 h-4 text-[#2563EB]" />
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Mumbai Interactive Flood Map
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLegendOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 py-1 text-xs font-semibold text-[var(--fg-ink)]"
            >
              <Layers className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{legendOpen ? 'Hide Legend' : 'Legend'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenReportModal}
              className="inline-flex items-center gap-1 rounded-full bg-[#2563EB] px-3 py-1 text-xs font-bold text-white hover:bg-[#4F46E5] transition-colors"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>+ Report</span>
            </button>
          </div>
        </div>

        {/* Clean Horizontal Scrollable Layer Chips (No Overlap) */}
        <div className="flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {(
            [
              ['modelledRisk', 'Modelled Risk'],
              ['reports', 'Citizen Reports'],
              ['verifiedIncidents', 'Verified Incidents'],
              ['unknownCoverage', 'Unknown Drainage'],
            ] as Array<[keyof MapLayerVisibility, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleLayer(key)}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                layerVisibility[key]
                  ? 'border-[#2563EB] bg-[#2563EB] text-white'
                  : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Active Synchronized Danger Zone Hazard Pill */}
        {activeDangerZones.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {activeDangerZones.slice(0, 2).map((zone) => {
              const depthText = zone.depthCm ? `${Math.round(zone.depthCm)} cm` : zone.severity.toUpperCase();
              return (
                <div
                  key={zone.id}
                  className="inline-flex items-center gap-2 rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-200"
                >
                  <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse" />
                  <span>
                    Active Waterlogging Zone: {depthText} — Avoid Low-Lying Corridors ({zone.name})
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Sensor Surge Telemetry Callout Card */}
        {focusedSensor && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-rose-800 dark:text-rose-200">
                Active Sensor Surge: {focusedSensor.name}
              </div>
              <div className="text-[11px] text-rose-700 dark:text-rose-300">
                Measured Depth: <strong>{Math.round(focusedSensor.depthCm)} cm</strong> · Stage:{' '}
                <strong>{focusedSensor.floodStage}</strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFocusedSensor(null)}
              className="rounded-lg border border-rose-400/40 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-200"
            >
              Clear Focus
            </button>
          </div>
        )}

        <div className="h-[420px] sm:h-[500px] rounded-2xl overflow-hidden border border-[var(--fg-border)]">
          <MapCanvas
            role="citizen"
            riskGrid={riskGrid}
            hotspots={hotspots}
            reports={reports}
            publicIncidents={publicIncidents}
            sensors={simulatedSensors}
            emergencyZones={rescueState?.emergencyZones ?? []}
            highlightedSensor={focusedSensor}
            focusTarget={mapFocusTarget}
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

        {legendOpen && <MapLegendPanel />}

        {/* Selected Corridor Card Rendered Cleanly BELOW the Map (Zero Map Obstruction) */}
        {explainData && (
          <div className="animate-fade-up">
            <ExplainPopup data={explainData} onClose={onCloseExplain} />
          </div>
        )}
      </section>
    </motion.div>
  );
}
