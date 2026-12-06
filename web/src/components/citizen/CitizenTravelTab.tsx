'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Car,
  Compass,
  MapPin,
  Navigation,
  ShieldAlert,
  Train,
  X,
} from 'lucide-react';
import {
  fetchMultimodalRoute,
  fetchRailStatus,
  fetchTrafficIncidents,
  type MultimodalRouteResponse,
  type RailStatusResponse,
  type TrafficIncidentsResponse,
} from '@/lib/api';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_NEIGHBOURHOODS,
  VEHICLE_PROFILES,
  type VehicleType,
} from '@shared/constants';
import type {
  CitizenFloodReport,
  ComputedRoute,
  ExplainResponse,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  RouteResponse,
  TelemetryCondition,
} from '@shared/types';
import MapCanvas from '@/components/MapCanvas';
import { AnimatedButton } from '@/components/ui/Button';
import { SegmentedTabs } from '@/components/ui/MotionPrimitives';
import {
  Disclosure,
  EmptyState,
  ErrorBanner,
  MapLegendPanel,
  ProvenanceBadge,
  StatusBadge,
} from '@/components/ui/Primitives';
import { getLabelEntry } from '@/lib/labels';

interface CitizenTravelTabProps {
  vehicleType: VehicleType;
  onVehicleChange: (v: VehicleType) => void;
  origin: { name: string; lat: number; lng: number } | null;
  dest: { name: string; lat: number; lng: number } | null;
  onSelectOrigin: (o: { name: string; lat: number; lng: number } | null) => void;
  onSelectDest: (d: { name: string; lat: number; lng: number } | null) => void;
  onUseGpsOrigin: () => void;
  pickMode: 'origin' | 'dest' | null;
  onStartPick: (mode: 'origin' | 'dest' | null) => void;
  onComputeRoute: () => void;
  routeResult: RouteResponse | null;
  routeLoading: boolean;
  routeError: string | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  userLocation: { lat: number; lng: number } | null;
  explainData: ExplainResponse | null;
  selectedEdgeId: string | null;
  onMapInspect: (lat: number, lng: number, edgeId?: string) => void;
  onCloseExplain: () => void;
}

const CITIZEN_VEHICLES: VehicleType[] = ['pedestrian', 'two_wheeler', 'sedan', 'suv'];

function RouteCandidateCard({
  title,
  route,
  provenanceStatus,
  offlineMode,
}: {
  title: string;
  route: ComputedRoute;
  provenanceStatus: TelemetryCondition['provenance']['status'] | undefined;
  offlineMode: boolean;
}) {
  const highHazardCount = route.highHazardSegments ?? 0;
  const unmappedDrainageCount = route.uncertainDrainageSegments ?? 0;

  return (
    <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-bold text-[var(--fg-ink)]">{title}</h3>
        <ProvenanceBadge status={provenanceStatus ?? 'unavailable'} offlineMode={offlineMode} />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-md bg-[var(--fg-subtle)] p-3 text-xs">
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">Distance</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {route.distanceKm.toFixed(2)} km
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">Estimated time</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {Math.round(route.etaMinutes)} min
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">Exposure cost</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {route.avgExposureCost.toFixed(1)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">Peak risk</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {Math.round(route.maxRiskScore)}/100
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">Average risk</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {Math.round(route.avgRiskScore)}/100
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[var(--fg-secondary)]">High-hazard / Unmapped</div>
          <div className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
            {highHazardCount} / {unmappedDrainageCount}
          </div>
        </div>
      </div>

      {route.turnHints && route.turnHints.length > 0 && (
        <Disclosure title={`Corridor Sequence (${route.turnHints.length} corridors)`}>
          <ol className="list-decimal pl-4 space-y-1 text-xs text-[var(--fg-secondary)]">
            {route.turnHints.map((c: string, idx: number) => (
              <li key={`${c}-${idx}`}>{c}</li>
            ))}
          </ol>
        </Disclosure>
      )}
    </div>
  );
}

export default function CitizenTravelTab({
  vehicleType,
  onVehicleChange,
  origin,
  dest,
  onSelectOrigin,
  onSelectDest,
  onUseGpsOrigin,
  pickMode,
  onStartPick,
  onComputeRoute,
  routeResult,
  routeLoading,
  routeError,
  telemetry,
  offlineMode,
  riskGrid,
  hotspots,
  reports,
  publicIncidents,
  userLocation,
  explainData,
  selectedEdgeId,
  onMapInspect,
  onCloseExplain,
}: CitizenTravelTabProps) {
  const [mapExpanded, setMapExpanded] = useState(true);
  const [railStatus, setRailStatus] = useState<RailStatusResponse | null>(null);
  const [trafficStatus, setTrafficStatus] = useState<TrafficIncidentsResponse | null>(null);
  const [multimodal, setMultimodal] = useState<MultimodalRouteResponse | null>(null);
  const [multimodalLoading, setMultimodalLoading] = useState(false);

  const runMultimodalCompare = async (
    o: { name: string; lat: number; lng: number },
    d: { name: string; lat: number; lng: number }
  ) => {
    setMultimodalLoading(true);
    try {
      const res = await fetchMultimodalRoute({
        originLat: o.lat,
        originLng: o.lng,
        destLat: d.lat,
        destLng: d.lng,
        originName: o.name,
        destName: d.name,
        vehicleType,
        offlineMode,
      });
      setMultimodal(res);
    } catch {
      // keep existing state on transient error
    } finally {
      setMultimodalLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fetchRailStatus(), fetchTrafficIncidents()]).then(
      ([railRes, trafficRes]) => {
        if (cancelled) return;
        if (railRes.status === 'fulfilled') setRailStatus(railRes.value);
        if (trafficRes.status === 'fulfilled') setTrafficStatus(trafficRes.value);
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const originValue = origin ? `${origin.lat},${origin.lng}` : '';
  const destValue = dest ? `${dest.lat},${dest.lng}` : '';

  const groupedAlerts = useMemo(() => {
    const raw = routeResult?.safeRoute?.warnings || routeResult?.standardRoute?.warnings || [];
    const counts = new Map<string, { label: string; count: number }>();
    for (const w of raw) {
      const normalized = `${w.segmentName} (${getLabelEntry(w.evidenceStatus).label})`;
      const prev = counts.get(normalized);
      if (prev) prev.count += 1;
      else counts.set(normalized, { label: normalized, count: 1 });
    }
    return Array.from(counts.values());
  }, [routeResult]);

  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';

  return (
    <div className="space-y-5">
      {/* STEP 1: Travel Profile */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
              Journey Exposure Planner
            </h1>
            <p className="text-xs text-[var(--fg-secondary)]">
              Compare modelled exposure candidates across Mumbai arterial corridors.
            </p>
          </div>
          <ProvenanceBadge status={provenanceStatus} offlineMode={offlineMode} />
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-[var(--fg-secondary)]">
            Step 1: Travel Profile
          </div>
          <SegmentedTabs
            ariaLabel="Travel profile"
            layoutId="travel-vehicle-tabs"
            value={vehicleType}
            onChange={(v) => onVehicleChange(v as VehicleType)}
            items={CITIZEN_VEHICLES.map((v) => ({
              id: v,
              label: VEHICLE_PROFILES[v].label,
            }))}
          />
        </div>

        {/* STEP 2 & 3: Origin & Destination */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[var(--fg-secondary)]">
              Step 2: Origin
            </label>
            <select
              aria-label="Select origin"
              value={originValue}
              onChange={(e) => {
                const found = MUMBAI_NEIGHBOURHOODS.find(
                  (n) => `${n.lat},${n.lng}` === e.target.value
                );
                onSelectOrigin(found ? { name: found.name, lat: found.lat, lng: found.lng } : null);
              }}
              className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)]"
            >
              <option value="">Select Mumbai origin...</option>
              {MUMBAI_NEIGHBOURHOODS.map((n) => (
                <option key={n.id} value={`${n.lat},${n.lng}`}>
                  {n.name} ({n.ward})
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              <AnimatedButton size="sm" variant="secondary" leftIcon={<Compass className="w-3.5 h-3.5" />} onClick={onUseGpsOrigin}>
                GPS
              </AnimatedButton>
              <AnimatedButton
                size="sm"
                variant={pickMode === 'origin' ? 'primary' : 'secondary'}
                leftIcon={<MapPin className="w-3.5 h-3.5" />}
                onClick={() => onStartPick(pickMode === 'origin' ? null : 'origin')}
              >
                Map
              </AnimatedButton>
              {origin && (
                <AnimatedButton size="sm" variant="ghost" leftIcon={<X className="w-3.5 h-3.5" />} onClick={() => onSelectOrigin(null)}>
                  Clear
                </AnimatedButton>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[var(--fg-secondary)]">
              Step 3: Destination
            </label>
            <select
              aria-label="Select destination"
              value={destValue}
              onChange={(e) => {
                const all = [
                  ...MUMBAI_NEIGHBOURHOODS.map((n) => ({ name: n.name, lat: n.lat, lng: n.lng, ward: n.ward })),
                  ...MUMBAI_HOSPITALS_META.map((h) => ({ name: h.name, lat: h.lat, lng: h.lng, ward: h.ward })),
                ];
                const found = all.find((x) => `${x.lat},${x.lng}` === e.target.value);
                onSelectDest(found ? { name: found.name, lat: found.lat, lng: found.lng } : null);
              }}
              className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)]"
            >
              <option value="">Select Mumbai destination...</option>
              {MUMBAI_NEIGHBOURHOODS.map((n) => (
                <option key={n.id} value={`${n.lat},${n.lng}`}>
                  {n.name} ({n.ward})
                </option>
              ))}
              {MUMBAI_HOSPITALS_META.map((h) => (
                <option key={h.id} value={`${h.lat},${h.lng}`}>
                  {h.name} ({h.ward})
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              <AnimatedButton
                size="sm"
                variant={pickMode === 'dest' ? 'primary' : 'secondary'}
                leftIcon={<MapPin className="w-3.5 h-3.5" />}
                onClick={() => onStartPick(pickMode === 'dest' ? null : 'dest')}
              >
                Map
              </AnimatedButton>
              {dest && (
                <AnimatedButton size="sm" variant="ghost" leftIcon={<X className="w-3.5 h-3.5" />} onClick={() => onSelectDest(null)}>
                  Clear
                </AnimatedButton>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-[var(--fg-secondary)]">
            Address geocoding is not connected. Select a Mumbai landmark, hospital, or tap on the map.
          </p>
          <AnimatedButton
            variant="primary"
            size="md"
            loading={routeLoading}
            disabled={!origin || !dest}
            leftIcon={<Navigation className="w-4 h-4" />}
            trailingArrow
            onClick={onComputeRoute}
          >
            Compare Route Candidates
          </AnimatedButton>
        </div>
      </section>

      {/* Mumbai Rail & Traffic Spillover Strip */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Train className="w-4 h-4 text-[var(--fg-teal)] shrink-0" />
            <h2 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
              Mumbai Rail &amp; Traffic Spillover
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
            <span
              className={`rounded-full px-2 py-0.5 whitespace-nowrap ${
                railStatus?.live
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              RAIL: {railStatus?.live ? 'LIVE' : railStatus?.status === 'STALE_CACHE' ? 'CACHED' : 'FALLBACK'}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 whitespace-nowrap ${
                trafficStatus?.live
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              TRAFFIC: {trafficStatus?.live ? 'LIVE' : trafficStatus?.status === 'STALE_CACHE' ? 'CACHED' : 'FALLBACK'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(railStatus?.corridors ?? [
            { id: 'western', name: 'Western Line', status: 'normal', delayMinutes: 0, stations: [] },
            { id: 'central', name: 'Central Line', status: 'normal', delayMinutes: 0, stations: [] },
            { id: 'harbour', name: 'Harbour Line', status: 'normal', delayMinutes: 0, stations: [] },
          ]).map((c) => {
            const delayed = c.status !== 'normal' || c.delayMinutes > 0;
            return (
              <div
                key={c.id}
                className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 px-3 py-2 flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-semibold text-[var(--fg-ink)] truncate">{c.name}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                    delayed
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {delayed ? (c.delayMinutes > 0 ? `+${c.delayMinutes}m` : c.status.toUpperCase()) : 'Normal'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-secondary)] pt-0.5">
          <span className="inline-flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-[var(--fg-teal)] shrink-0" />
            <span>
              Active road incidents:{' '}
              <strong className="font-mono text-[var(--fg-ink)]">
                {trafficStatus?.incidentCount ?? 0}
              </strong>
            </span>
          </span>
          <span className="text-[11px]">
            Greater Mumbai corridor spillover context
          </span>
        </div>
        <details className="text-[11px] text-[var(--fg-secondary)]">
          <summary className="cursor-pointer font-semibold text-[var(--fg-teal)] hover:underline">
            Data Sources &amp; How Routes Are Calculated
          </summary>
          <div className="mt-1.5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 p-2.5 space-y-1">
            <div>
              <strong>Feeds:</strong> Open-Meteo Rainfall &amp; Tide · TomTom Traffic v5 ({trafficStatus?.live ? 'LIVE' : 'CACHED'}) · RailCore Suburban Rail ({railStatus?.live ? 'LIVE' : 'CACHED'})
            </div>
            <div>
              <strong>Routing:</strong> Flood-weighted Dijkstra over 1,183-node Mumbai road graph (elevation, HAND, rainfall, tide, verified closures) compared against 3-line Suburban Rail topology.
            </div>
          </div>
        </details>
      </section>

      {/* Road vs. Local Train Multimodal Comparison */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
              Compare Road vs. Local Train
            </h2>
            <p className="text-[11px] text-[var(--fg-secondary)]">
              Side-by-side flood-weighted road vs. Mumbai Suburban Rail (RailCore Live).
            </p>
          </div>
          {origin && dest && (
            <AnimatedButton
              size="sm"
              variant="secondary"
              loading={multimodalLoading}
              onClick={() => void runMultimodalCompare(origin, dest)}
            >
              Compare Current Route
            </AnimatedButton>
          )}
        </div>

        {/* 1-Tap Mumbai Demo Presets */}
        <div className="flex flex-wrap gap-2">
          {[
            {
              label: 'Dadar → Andheri',
              o: { name: 'Dadar', lat: 19.0178, lng: 72.8432 },
              d: { name: 'Andheri', lat: 19.1197, lng: 72.8464 },
            },
            {
              label: 'CSMT → Thane',
              o: { name: 'CSMT', lat: 18.9402, lng: 72.8355 },
              d: { name: 'Thane', lat: 19.186, lng: 72.9759 },
            },
            {
              label: 'Bandra → Kurla',
              o: { name: 'Bandra', lat: 19.0544, lng: 72.8402 },
              d: { name: 'Kurla', lat: 19.0658, lng: 72.8794 },
            },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={multimodalLoading}
              onClick={() => {
                onSelectOrigin(preset.o);
                onSelectDest(preset.d);
                void runMultimodalCompare(preset.o, preset.d);
              }}
              className="min-h-[34px] rounded-full border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 text-xs font-semibold text-[var(--fg-ink)] hover:border-[var(--fg-teal)] transition-colors whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {multimodal && (
          <div className="space-y-3">
            <div className="rounded-md bg-[var(--fg-teal-soft)] border border-[var(--fg-teal)]/25 px-3.5 py-2 text-xs text-[var(--fg-ink)]">
              <strong className="text-[var(--fg-teal)]">
                Recommended: {multimodal.recommendedMode === 'RAIL' ? 'Local Train' : 'Road'}
              </strong>{' '}
              — {multimodal.recommendationReason}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Road Route Card */}
              <div
                className={`rounded-md border p-4 space-y-2.5 ${
                  multimodal.recommendedMode === 'ROAD'
                    ? 'border-[var(--fg-teal)] bg-[var(--fg-subtle)]/40'
                    : 'border-[var(--fg-border)] bg-[var(--fg-surface)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-heading text-sm font-bold text-[var(--fg-ink)]">
                    <Car className="w-4 h-4 text-[var(--fg-teal)]" />
                    <span>Road Route (TomTom + Flood Map)</span>
                  </div>
                  {multimodal.recommendedMode === 'ROAD' && (
                    <span className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap">
                      Recommended
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">ETA</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      {multimodal.roadOption.etaMin} min
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">Max Depth</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      {multimodal.roadOption.maxDepthCm} cm
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">Safety</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      {multimodal.roadOption.safetyScore}/100
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-[var(--fg-secondary)]">
                  Distance: <span className="font-mono">{multimodal.roadOption.distanceKm} km</span> · Active TomTom incidents:{' '}
                  <span className="font-mono">{multimodal.roadOption.activeTrafficDelays}</span>
                </div>
              </div>

              {/* Local Train Route Card */}
              <div
                className={`rounded-md border p-4 space-y-2.5 ${
                  multimodal.recommendedMode === 'RAIL'
                    ? 'border-[var(--fg-teal)] bg-[var(--fg-subtle)]/40'
                    : 'border-[var(--fg-border)] bg-[var(--fg-surface)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-heading text-sm font-bold text-[var(--fg-ink)]">
                    <Train className="w-4 h-4 text-[var(--fg-teal)]" />
                    <span>Local Train Route (RailCore Live)</span>
                  </div>
                  {multimodal.recommendedMode === 'RAIL' && (
                    <span className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap">
                      Recommended
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">Total ETA</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      {multimodal.railOption.totalEtaMin} min
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">Rail Delay</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      +{multimodal.railOption.delayMinutes} min
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--fg-secondary)]">Safety</div>
                    <div className="font-mono font-bold text-[var(--fg-ink)]">
                      {multimodal.railOption.safetyScore}/100
                    </div>
                  </div>
                </div>

                {/* Station Pill Trail */}
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  {multimodal.railOption.stations.map((st, idx) => (
                    <React.Fragment key={`${st}-${idx}`}>
                      <span className="rounded-full bg-[var(--fg-subtle)] border border-[var(--fg-border)] px-2 py-0.5 font-semibold text-[var(--fg-ink)]">
                        {st}
                      </span>
                      {idx < multimodal.railOption.stations.length - 1 && (
                        <span className="text-[var(--fg-secondary)]">→</span>
                      )}
                    </React.Fragment>
                  ))}
                  {multimodal.railOption.interchange && (
                    <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2 py-0.5 font-bold">
                      Change at {multimodal.railOption.interchange}
                    </span>
                  )}
                </div>

                {multimodal.railOption.sampleTrains.length > 0 && (
                  <div className="text-[11px] text-[var(--fg-secondary)]">
                    Live board: {multimodal.railOption.sampleTrains[0].trainNumber}{' '}
                    {multimodal.railOption.sampleTrains[0].trainName} (
                    {multimodal.railOption.sampleTrains[0].status})
                  </div>
                )}

                {multimodal.railOption.trackFloodWarnings.length > 0 && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                    {multimodal.railOption.trackFloodWarnings[0]}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {routeError && <ErrorBanner message={routeError} />}

      {/* STEP 4: Compare Candidates */}
      {routeResult && (
        <section className="space-y-4">
          {!routeResult.coverageSupported && (
            <StatusBadge tone="warning" label="Outside Mumbai Graph Coverage" />
          )}

          {!routeResult.safeRouteFound && (
            <div className="rounded-md border border-[var(--fg-crimson)]/35 bg-[var(--fg-crimson-tint)] p-3.5 text-xs text-[var(--fg-crimson-ink)] flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {routeResult.noSafeRouteReason || 'No lower-exposure candidate found within vehicle screening limits.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {routeResult.safeRoute && (
              <RouteCandidateCard
                title="Lower estimated exposure candidate"
                route={routeResult.safeRoute}
                provenanceStatus={provenanceStatus}
                offlineMode={offlineMode}
              />
            )}
            {routeResult.standardRoute && (
              <RouteCandidateCard
                title="Fastest available candidate"
                route={routeResult.standardRoute}
                provenanceStatus={provenanceStatus}
                offlineMode={offlineMode}
              />
            )}
          </div>

          {groupedAlerts.length > 0 && (
            <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-2">
              <div className="text-xs font-semibold text-[var(--fg-ink)] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[var(--fg-amber)]" />
                <span>Corridor Advisories</span>
              </div>
              <ul className="space-y-1 text-xs text-[var(--fg-secondary)]">
                {groupedAlerts.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-2">
                    <span>{item.label}</span>
                    {item.count > 1 && (
                      <span className="font-mono text-[11px] rounded-md bg-[var(--fg-subtle)] px-1.5 py-0.5">
                        x{item.count}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Disclosure title="Routing assumptions and limitations">
            <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">
              Lower estimated exposure does not guarantee road passability or dry tarmac. Screening excludes hard-blocked corridors and weights unmapped drainage segments conservatively.
            </p>
          </Disclosure>
        </section>
      )}

      {!routeResult && !routeLoading && (
        <EmptyState
          icon={<Navigation className="w-5 h-5" />}
          title="Select an origin and destination to compare route candidates."
          description="Lower estimated exposure does not guarantee road passability or dry tarmac."
        />
      )}

      {/* Map */}
      <section className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-sm font-bold text-[var(--fg-ink)]">Google Maps-Style Route Screening</h2>
          <AnimatedButton size="sm" variant="ghost" onClick={() => setMapExpanded((v) => !v)}>
            {mapExpanded ? 'Collapse' : 'Expand Fullscreen'}
          </AnimatedButton>
        </div>
        {mapExpanded && (
          <div className="h-[460px] sm:h-[560px] rounded-xl overflow-hidden border border-[var(--fg-border)]">
            <MapCanvas
              role="citizen"
              riskGrid={riskGrid}
              hotspots={hotspots}
              reports={reports}
              publicIncidents={publicIncidents}
              routeResult={routeResult}
              isolation={null}
              pickMode={pickMode}
              originCoord={origin}
              destCoord={dest}
              userLocation={userLocation}
              selectedEdgeId={selectedEdgeId}
              onMapClick={onMapInspect}
            />
          </div>
        )}
        {explainData && (
          <div className="rounded-xl border border-[#2563EB]/30 bg-[var(--fg-subtle)] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs animate-fade-up">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[var(--fg-ink)] truncate">
                  {explainData.targetName || 'Selected Corridor'}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    explainData.riskCategory === 'high'
                      ? 'bg-[#E11D48]/15 text-[#E11D48]'
                      : explainData.riskCategory === 'moderate'
                      ? 'bg-amber-500/15 text-amber-700'
                      : 'bg-[#059669]/15 text-[#059669]'
                  }`}
                >
                  {explainData.riskCategory}
                </span>
              </div>
              <div className="text-[11px] text-[var(--fg-secondary)] font-mono">
                Est. Depth: {Math.round((explainData.riskScore / 100) * 52)} cm · Score {Math.round(explainData.riskScore)}/100
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onSelectOrigin({
                    name: explainData.targetName || 'Selected Start',
                    lat: explainData.lat,
                    lng: explainData.lng,
                  });
                  onCloseExplain();
                }}
                className="min-h-[34px] rounded-lg bg-[#2563EB] px-3 text-[11px] font-bold text-white"
              >
                Set as Start (A)
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectDest({
                    name: explainData.targetName || 'Selected Destination',
                    lat: explainData.lat,
                    lng: explainData.lng,
                  });
                  onCloseExplain();
                }}
                className="min-h-[34px] rounded-lg bg-[#0F172A] px-3 text-[11px] font-bold text-white"
              >
                Set as End (B)
              </button>
              <button
                type="button"
                aria-label="Close selected corridor"
                onClick={onCloseExplain}
                className="min-h-[34px] px-2 text-sm font-bold text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]"
              >
                ×
              </button>
            </div>
          </div>
        )}
        <MapLegendPanel />
      </section>
    </div>
  );
}
