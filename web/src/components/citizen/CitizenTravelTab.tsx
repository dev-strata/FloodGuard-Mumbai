'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Compass,
  MapPin,
  Navigation,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_NEIGHBOURHOODS,
  VEHICLE_PROFILES,
  type VehicleType,
} from '@shared/constants';
import type {
  CitizenFloodReport,
  ExplainResponse,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  RouteResponse,
  TelemetryCondition,
} from '@shared/types';
import MapCanvas from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';
import {
  EmptyState,
  ErrorBanner,
  MapLegendPanel,
  SectionHeader,
  StatusBadge,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';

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
  const [selectedCandidate, setSelectedCandidate] = useState<'lower_exposure' | 'fastest'>(
    'lower_exposure'
  );

  const destinationChoices = [
    ...MUMBAI_NEIGHBOURHOODS.map((n) => ({
      id: `nb-${n.id}`,
      name: `${n.name} (Ward ${n.ward})`,
      lat: n.lat,
      lng: n.lng,
    })),
    ...MUMBAI_HOSPITALS_META.map((h) => ({
      id: `hp-${h.id}`,
      name: `${h.name} (Hospital • Ward ${h.ward})`,
      lat: h.lat,
      lng: h.lng,
    })),
  ];

  const safeRoute = routeResult?.safeRoute ?? null;
  const standardRoute = routeResult?.standardRoute ?? null;
  const activeRoute = selectedCandidate === 'lower_exposure' ? safeRoute : standardRoute;
  const routesIdentical =
    safeRoute &&
    standardRoute &&
    Math.abs(safeRoute.distanceKm - standardRoute.distanceKm) < 0.05 &&
    Math.abs(safeRoute.maxRiskScore - standardRoute.maxRiskScore) < 0.5;

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Journey Exposure Planner"
        subtitle="Compare the fastest arterial route against a lower estimated flood-exposure candidate across covered Mumbai corridors (arterial network only — residential lanes excluded)."
      />

      <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide={false} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Controls & Results */}
        <div className="lg:col-span-5 space-y-4">
          {/* Planner Form */}
          <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-4">
            {/* Travel Mode */}
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wide text-[#627586] mb-2">
                Travel Mode (Screening Profile)
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                {CITIZEN_VEHICLES.map((vk) => {
                  const vp = VEHICLE_PROFILES[vk];
                  const active = vehicleType === vk;
                  return (
                    <button
                      key={vk}
                      type="button"
                      onClick={() => onVehicleChange(vk)}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors min-h-[44px] ${
                        active
                          ? 'border-[#176B70] bg-[#E6F4F4] text-[#102A43]'
                          : 'border-[#DCE4E9] bg-[#F8FAFB] text-[#627586] hover:border-[#94A3B8]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{vp.label}</div>
                      <div className="text-[11px] font-mono tabular-nums mt-0.5">
                        ~{vp.maxSafeDepthCm} cm proxy
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Origin */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="travel-origin" className="text-xs font-semibold text-[#102A43]">
                  Origin
                </label>
                {origin && (
                  <button
                    type="button"
                    onClick={() => onSelectOrigin(null)}
                    className="text-xs text-[#627586] hover:text-[#102A43] inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" /> Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  id="travel-origin"
                  value={origin?.name || ''}
                  onChange={(e) => {
                    const found = MUMBAI_NEIGHBOURHOODS.find((q) => q.name === e.target.value);
                    if (found) onSelectOrigin({ name: found.name, lat: found.lat, lng: found.lng });
                  }}
                  className="flex-1 min-w-[180px] rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2.5 text-sm text-[#172B3A] outline-none focus:border-[#176B70]"
                >
                  <option value="">Choose neighbourhood or pin map...</option>
                  {origin &&
                    !MUMBAI_NEIGHBOURHOODS.some((q) => q.name === origin.name) && (
                      <option value={origin.name}>{origin.name}</option>
                    )}
                  {MUMBAI_NEIGHBOURHOODS.map((q) => (
                    <option key={q.id} value={q.name}>
                      {q.name} (Ward {q.ward})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={onUseGpsOrigin}
                  title="Use current GPS location as origin"
                  className="rounded-xl border border-[#DCE4E9] bg-white px-3 py-2 text-xs font-semibold text-[#102A43] hover:bg-[#F3F6F8] inline-flex items-center gap-1 min-h-[42px]"
                >
                  <Compass className="w-4 h-4 text-[#176B70]" />
                  <span>GPS</span>
                </button>
                <button
                  type="button"
                  onClick={() => onStartPick(pickMode === 'origin' ? null : 'origin')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold inline-flex items-center gap-1 min-h-[42px] ${
                    pickMode === 'origin'
                      ? 'border-[#102A43] bg-[#102A43] text-white'
                      : 'border-[#DCE4E9] bg-white text-[#102A43] hover:bg-[#F3F6F8]'
                  }`}
                >
                  <MapPin className="w-4 h-4" />
                  <span>Map</span>
                </button>
              </div>
            </div>

            {/* Destination */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="travel-dest" className="text-xs font-semibold text-[#102A43]">
                  Destination
                </label>
                {dest && (
                  <button
                    type="button"
                    onClick={() => onSelectDest(null)}
                    className="text-xs text-[#627586] hover:text-[#102A43] inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" /> Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  id="travel-dest"
                  value={dest?.name || ''}
                  onChange={(e) => {
                    const found = destinationChoices.find((d) => d.name === e.target.value);
                    if (found) onSelectDest({ name: found.name, lat: found.lat, lng: found.lng });
                  }}
                  className="flex-1 min-w-[180px] rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2.5 text-sm text-[#172B3A] outline-none focus:border-[#176B70]"
                >
                  <option value="">Choose destination or pin map...</option>
                  {dest &&
                    !destinationChoices.some((d) => d.name === dest.name) && (
                      <option value={dest.name}>{dest.name}</option>
                    )}
                  {destinationChoices.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onStartPick(pickMode === 'dest' ? null : 'dest')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold inline-flex items-center gap-1 min-h-[42px] ${
                    pickMode === 'dest'
                      ? 'border-[#176B70] bg-[#176B70] text-white'
                      : 'border-[#DCE4E9] bg-white text-[#102A43] hover:bg-[#F3F6F8]'
                  }`}
                >
                  <MapPin className="w-4 h-4" />
                  <span>Map</span>
                </button>
              </div>
              <p className="text-[11px] text-[#627586]">
                Address geocoding is not connected; select a Mumbai hub above or tap Map to place an exact pin.
              </p>
            </div>

            <button
              type="button"
              disabled={routeLoading || !origin || !dest}
              onClick={onComputeRoute}
              className="w-full rounded-xl bg-[#176B70] px-4 py-3 text-sm font-semibold text-white hover:bg-[#115256] disabled:opacity-50 inline-flex items-center justify-center gap-2 min-h-[46px]"
            >
              {routeLoading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Calculating Route Candidates...</span>
                </>
              ) : (
                <>
                  <Navigation className="w-4 h-4" />
                  <span>Compare Route Candidates</span>
                </>
              )}
            </button>
          </div>

          {routeError && (
            <ErrorBanner
              title="Routing request could not complete"
              message={routeError}
              onRetry={onComputeRoute}
            />
          )}

          {routeResult && !routeResult.coverageSupported && (
            <div className="rounded-2xl border border-[#C65B50]/45 bg-[#FCEBE9] p-4 text-sm text-[#8A2E25] space-y-2">
              <div className="font-semibold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Outside Supported Mumbai Graph Coverage</span>
              </div>
              <p className="text-xs leading-relaxed">
                {routeResult.unsupportedReason ||
                  'One or both selected pins are beyond 2,500 m from covered arterial roads. No route can be fabricated here.'}
              </p>
            </div>
          )}

          {routeResult && routeResult.coverageSupported && !safeRoute && (
            <div className="rounded-2xl border border-[#C65B50]/50 bg-[#FCEBE9] p-4 text-sm text-[#8A2E25] space-y-3">
              <div className="font-bold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  {routeResult.noSafeRouteReason ||
                    'No safe route found with currently available road information.'}
                </span>
              </div>
              {routeResult.excludedBlockedSegments && routeResult.excludedBlockedSegments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">
                    Excluded Verified Closures / Blocking Incidents (
                    {routeResult.excludedBlockedCount ?? routeResult.excludedBlockedSegments.length}):
                  </div>
                  {routeResult.excludedBlockedSegments.slice(0, 5).map((blk, i) => (
                    <button
                      key={`${blk.edgeId}-${i}`}
                      type="button"
                      onClick={() => onMapInspect(blk.lat, blk.lng, blk.edgeId)}
                      className="w-full text-left rounded-lg border border-[#C65B50]/35 bg-white px-3 py-1.5 text-xs hover:bg-[#FFF5F4]"
                    >
                      <span className="font-semibold">{blk.segmentName}:</span> {blk.reason}
                    </button>
                  ))}
                </div>
              )}
              {standardRoute && (
                <div className="rounded-xl border border-[#D69A35]/60 bg-[#FDF5E6] p-3 text-xs text-[#85580A] space-y-1">
                  <div className="font-bold uppercase">
                    {standardRoute.unscreenedWarning ||
                      'Not safety-screened — closures or hazards may make this route unsafe.'}
                  </div>
                  <div className="font-mono tabular-nums">
                    Unscreened arterial reference: {standardRoute.distanceKm} km • ~
                    {standardRoute.etaMinutes} min • Blocked segments on path:{' '}
                    {standardRoute.blockedSegmentsCount ?? 0}
                  </div>
                </div>
              )}
            </div>
          )}

          {routeResult && routeResult.coverageSupported && safeRoute && standardRoute && (
            <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-[#102A43]">Route Comparison</h3>
                <StatusBadge
                  tone={telemetryToBadgeTone(routeResult.telemetry?.provenance?.status, offlineMode)}
                />
              </div>

              {(offlineMode ||
                routeResult.telemetry?.provenance?.status === 'stale' ||
                routeResult.telemetry?.provenance?.status === 'unavailable') && (
                <div className="rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] px-3 py-2 text-xs text-[#85580A]">
                  Calculated using stale, demo, or unavailable weather data — treat road exposure estimates with extra caution.
                </div>
              )}

              {(routeResult.excludedBlockedCount ?? 0) > 0 && (
                <div className="rounded-xl border border-[#176B70]/30 bg-[#E6F4F4] px-3 py-2 text-xs text-[#115256] space-y-1">
                  <div className="font-semibold">
                    Excluded {routeResult.excludedBlockedCount} verified closed/blocked segment(s) from safe routing.
                  </div>
                </div>
              )}

              {routesIdentical && (
                <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-xs text-[#627586]">
                  No separate lower-exposure alternative diverged from the fastest candidate on the current covered arterial network.
                </div>
              )}

              {/* Candidate Switch Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedCandidate('lower_exposure')}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    selectedCandidate === 'lower_exposure'
                      ? 'border-[#176B70] bg-[#E6F4F4]/70 ring-1 ring-[#176B70]'
                      : 'border-[#DCE4E9] bg-[#F8FAFB]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#176B70]">
                    Lower Estimated Exposure Candidate
                  </div>
                  <div className="mt-1.5 font-mono text-base font-bold tabular-nums text-[#102A43]">
                    {safeRoute.distanceKm} km • ~{safeRoute.etaMinutes} min
                  </div>
                  <div className="mt-1 text-xs text-[#627586] font-mono tabular-nums">
                    Peak risk {safeRoute.maxRiskScore}/100 • {safeRoute.uncertainDrainageSegments} unmapped
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedCandidate('fastest')}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    selectedCandidate === 'fastest'
                      ? 'border-[#102A43] bg-[#F1F5F9] ring-1 ring-[#102A43]'
                      : 'border-[#DCE4E9] bg-[#F8FAFB]'
                  }`}
                >
                    <div className="text-xs font-semibold text-[#102A43]">
                      Fastest Reference (Unscreened)
                    </div>
                    <div className="mt-1.5 font-mono text-base font-bold tabular-nums text-[#102A43]">
                      {standardRoute.distanceKm} km • ~{standardRoute.etaMinutes} min
                    </div>
                    <div className="mt-1 text-xs text-[#627586] font-mono tabular-nums">
                      Peak risk {standardRoute.maxRiskScore}/100 • Blocked:{' '}
                      {standardRoute.blockedSegmentsCount ?? 0}
                    </div>
                  </button>
                </div>

                {selectedCandidate === 'fastest' && standardRoute.unscreenedWarning && (
                  <div className="rounded-xl border border-[#C65B50]/45 bg-[#FCEBE9] px-3 py-2 text-xs font-semibold text-[#8A2E25]">
                    {standardRoute.unscreenedWarning}
                  </div>
                )}

              {/* Honest Disclaimer */}
              <div className="rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] px-3 py-2.5 text-xs text-[#85580A] leading-relaxed">
                <strong>Important:</strong> Lower estimated exposure does not guarantee road passability or dry tarmac. Street drainage capacity across unmapped corridors remains unknown.
              </div>

              {activeRoute && (
                <div className="space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#627586]">
                    Selected Route Details &amp; Highlights
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs font-mono tabular-nums">
                    <span className="rounded-lg bg-[#F3F6F8] border border-[#DCE4E9] px-2.5 py-1">
                      Avg Risk: {activeRoute.avgRiskScore}/100
                    </span>
                    <span className="rounded-lg bg-[#F3F6F8] border border-[#DCE4E9] px-2.5 py-1">
                      Exposure Cost: {activeRoute.maxExposureCost}
                    </span>
                    <span className="rounded-lg bg-[#F3F6F8] border border-[#DCE4E9] px-2.5 py-1">
                      High-Hazard Segs: {activeRoute.highHazardSegments}
                    </span>
                  </div>

                  {activeRoute.warnings.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-[#8A2E25] flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> Observed &amp; High-Exposure Alerts
                      </div>
                      {activeRoute.warnings.slice(0, 4).map((w, idx) => (
                        <button
                          key={`${w.segmentName}-${idx}`}
                          type="button"
                          onClick={() => onMapInspect(w.lat, w.lng)}
                          className="w-full text-left rounded-lg border border-[#C65B50]/30 bg-[#FCEBE9]/60 px-3 py-2 text-xs text-[#8A2E25] hover:bg-[#FCEBE9]"
                        >
                          <div className="font-semibold">
                            {w.segmentName} ({w.evidenceStatus.toUpperCase()})
                          </div>
                          <div>{w.message}</div>
                        </button>
                      ))}
                    </div>
                  )}

                  {activeRoute.turnHints.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#627586]">Corridor Sequence</div>
                      <ul className="space-y-1 text-xs text-[#172B3A]">
                        {activeRoute.turnHints.map((hint, idx) => (
                          <li key={idx} className="flex items-center gap-1.5">
                            <ArrowRight className="w-3 h-3 text-[#176B70] shrink-0" />
                            <span>{hint}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <ul className="text-[11px] text-[#627586] space-y-1 border-t border-[#DCE4E9] pt-2.5">
                {routeResult.screeningAssumptions.map((a, i) => (
                  <li key={i}>• {a}</li>
                ))}
              </ul>
            </div>
          )}

          {!routeResult && !routeLoading && !routeError && (
            <EmptyState
              icon={<Navigation className="w-5 h-5" />}
              title="Ready to compare routes"
              description="Choose your origin, destination, and vehicle profile above to compare fastest vs. lower-exposure road candidates."
            />
          )}
        </div>

        {/* Right Interactive Route Map */}
        <div className="lg:col-span-7 space-y-3">
          <div className="h-[420px] lg:h-[580px]">
            <MapCanvas
              theme="light"
              role="citizen"
              riskGrid={riskGrid}
              hotspots={hotspots}
              routeResult={routeResult}
              isolation={null}
              reports={reports}
              publicIncidents={publicIncidents}
              pickMode={pickMode}
              originCoord={origin}
              destCoord={dest}
              userLocation={userLocation}
              selectedEdgeId={selectedEdgeId}
              onMapClick={onMapInspect}
              onLocateMe={onUseGpsOrigin}
            />
          </div>
          {explainData && <ExplainPopup data={explainData} onClose={onCloseExplain} />}
          <MapLegendPanel />
        </div>
      </div>
    </div>
  );
}
