'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Bike,
  CarFront,
  Clock3,
  Compass,
  Footprints,
  MapPin,
  MapPinned,
  Navigation,
  RefreshCw,
  Route,
  ShieldCheck,
  ShieldAlert,
  Truck,
  X,
  type LucideIcon,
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

type CitizenVehicleType = Extract<
  VehicleType,
  'pedestrian' | 'two_wheeler' | 'sedan' | 'suv'
>;

const CITIZEN_VEHICLES: CitizenVehicleType[] = [
  'pedestrian',
  'two_wheeler',
  'sedan',
  'suv',
];

const VEHICLE_ICONS: Record<CitizenVehicleType, LucideIcon> = {
  pedestrian: Footprints,
  two_wheeler: Bike,
  sedan: CarFront,
  suv: Truck,
};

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
  const [guidanceOpen, setGuidanceOpen] = useState(false);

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
  const routeProfileMatches = routeResult?.vehicleType === vehicleType;
  const routeStatus = !routeResult
    ? 'Ready to plan'
    : !routeProfileMatches
    ? 'Recalculate for selected vehicle'
    : !routeResult.coverageSupported
    ? 'Outside supported coverage'
    : !safeRoute?.found
    ? 'No screened route found'
    : selectedCandidate === 'fastest'
    ? 'Unscreened reference'
    : safeRoute.meetsScreeningCriteria
    ? 'Screening criteria met'
    : 'Review route guidance';
  const routeStatusClasses = !routeResult
    ? 'border-[#DCE4E9] bg-white/10 text-white'
    : !routeProfileMatches
    ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#78350F]'
    : !routeResult.coverageSupported || !safeRoute?.found
    ? 'border-[#FECACA] bg-[#FEE2E2] text-[#7F1D1D]'
    : selectedCandidate === 'fastest'
    ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#78350F]'
    : safeRoute.meetsScreeningCriteria
    ? 'border-[#A7F3D0] bg-[#D1FAE5] text-[#065F46]'
    : 'border-[#FDE68A] bg-[#FEF3C7] text-[#78350F]';
  const routesIdentical =
    safeRoute &&
    standardRoute &&
    Math.abs(safeRoute.distanceKm - standardRoute.distanceKm) < 0.05 &&
    Math.abs(safeRoute.maxRiskScore - standardRoute.maxRiskScore) < 0.5;

  return (
    <div className="space-y-5">
      <section className="grid gap-5 rounded-[30px] border border-[#DCE4E9] bg-[#102A43] p-5 text-white shadow-sm sm:p-7 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)] lg:items-center">
        <div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#B9F5EC]">
            <Route className="h-3.5 w-3.5" aria-hidden="true" />
            Flood-aware route screening
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Journey Exposure Planner
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#D4E1EA]">
            Compare available Mumbai arterial routes using current flood-risk screening. Estimates
            do not guarantee passable or dry roads; follow official closures and on-street guidance.
          </p>
        </div>

        <div className="rounded-[24px] border border-white/10 bg-white/[0.07] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#B9F5EC]">
              Current corridor
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${routeStatusClasses}`}
            >
              {routeStatus}
            </span>
          </div>
          <div className="mt-3 flex items-start gap-3">
            <MapPinned className="mt-0.5 h-5 w-5 shrink-0 text-[#13B8A6]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold text-white">
                {origin && dest ? `${origin.name} → ${dest.name}` : 'Choose an origin and destination'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#D4E1EA]">
                {routeResult && !routeProfileMatches
                  ? `The displayed comparison uses ${VEHICLE_PROFILES[routeResult.vehicleType].label}. Recalculate to screen the selected vehicle.`
                  : routeResult?.coverageSupported && activeRoute?.found
                  ? `${activeRoute.distanceKm} km · approximately ${activeRoute.etaMinutes} min · ${
                      selectedCandidate === 'lower_exposure'
                        ? 'lower estimated exposure candidate'
                        : 'fastest reference route (unscreened)'
                    }`
                  : 'Choose a vehicle profile and compare routes to see available screening details.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide={false} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Controls & Results */}
        <div className="min-w-0 space-y-4 lg:col-span-5">
          {/* Planner Form */}
          <section
            aria-labelledby="planner-controls-title"
            className="space-y-5 rounded-[26px] border border-[#DCE4E9] bg-white p-4 shadow-sm sm:p-5"
          >
            <div>
              <h2 id="planner-controls-title" className="text-lg font-bold text-[#102A43]">
                Plan your journey
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#627586]">
                Select a travel profile and endpoints. FloodGuard screens major arterial corridors;
                residential lanes are not included.
              </p>
            </div>

            {/* Travel Mode */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-[#102A43]">
                Vehicle &amp; hydro-risk profile
              </legend>
              <p className="mb-3 text-xs leading-relaxed text-[#627586]">
                Depth figures are screening proxies, not manufacturer clearance or a guarantee of
                safe passage.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {CITIZEN_VEHICLES.map((vk) => {
                  const vp = VEHICLE_PROFILES[vk];
                  const active = vehicleType === vk;
                  const VehicleIcon = VEHICLE_ICONS[vk];
                  const hasVehicleScreening =
                    Boolean(routeResult) && routeResult?.vehicleType === vk;
                  const vehicleStatus = !hasVehicleScreening
                    ? 'Select to screen'
                    : !routeResult?.coverageSupported
                    ? 'No coverage'
                    : !routeResult.safeRoute?.found
                    ? 'No screened route'
                    : routeResult.safeRoute.meetsScreeningCriteria
                    ? 'Criteria met'
                    : 'Review guidance';
                  const vehicleStatusClasses = !hasVehicleScreening
                    ? 'bg-[#F1F5F9] text-[#52606D]'
                    : !routeResult?.coverageSupported || !routeResult.safeRoute?.found
                    ? 'bg-[#FEE2E2] text-[#7F1D1D]'
                    : routeResult.safeRoute.meetsScreeningCriteria
                    ? 'bg-[#D1FAE5] text-[#065F46]'
                    : 'bg-[#FEF3C7] text-[#78350F]';

                  return (
                    <button
                      key={vk}
                      type="button"
                      onClick={() => onVehicleChange(vk)}
                      aria-pressed={active}
                      className={`min-w-0 rounded-[20px] border p-3 text-left transition-all min-h-[118px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#13B8A6] ${
                        active
                          ? 'border-[#13B8A6] bg-[#E8FBF7] text-[#102A43] ring-1 ring-[#13B8A6]/35'
                          : 'border-[#DCE4E9] bg-[#F8FAFC] text-[#52606D] hover:border-[#8FDCD1] hover:bg-[#F4FCFA]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                            active
                              ? 'bg-[#13B8A6]/15 text-[#087F73]'
                              : 'bg-white text-[#52606D]'
                          }`}
                        >
                          <VehicleIcon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span
                          className={`max-w-[calc(100%-2.75rem)] rounded-full px-2 py-1 text-[10px] font-semibold leading-tight ${vehicleStatusClasses}`}
                        >
                          {vehicleStatus}
                        </span>
                      </div>
                      <span className="mt-2 block text-xs font-bold leading-snug text-[#102A43]">
                        {vp.label}
                      </span>
                      <span className="mt-1 block text-[11px] font-medium tabular-nums text-[#52606D]">
                        Clearance proxy ≤{vp.maxSafeDepthCm} cm
                      </span>
                      <span className="mt-0.5 block text-[10px] text-[#627586]">
                        Caution from ~{vp.cautionDepthCm} cm
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Origin */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="travel-origin" className="text-sm font-semibold text-[#102A43]">
                  Origin
                </label>
                {origin && (
                  <button
                    type="button"
                    onClick={() => onSelectOrigin(null)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs font-semibold text-[#52606D] hover:bg-[#F1F5F9] hover:text-[#102A43]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear
                  </button>
                )}
              </div>
              <div className="relative">
                <MapPin
                  className="pointer-events-none absolute left-4 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#13B8A6]"
                  aria-hidden="true"
                />
                <select
                  id="travel-origin"
                  value={origin?.name || ''}
                  onChange={(e) => {
                    const found = MUMBAI_NEIGHBOURHOODS.find((q) => q.name === e.target.value);
                    if (found) onSelectOrigin({ name: found.name, lat: found.lat, lng: found.lng });
                  }}
                  className="min-h-14 w-full min-w-0 appearance-none rounded-2xl border border-[#DCE4E9] bg-[#F8FAFC] py-3 pl-11 pr-4 text-sm text-[#102A43] outline-none focus:border-[#13B8A6] focus:ring-2 focus:ring-[#13B8A6]/20"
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
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onUseGpsOrigin}
                  title="Use current GPS location as origin"
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-[#DCE4E9] bg-white px-3 text-xs font-semibold text-[#102A43] hover:border-[#13B8A6] hover:bg-[#F4FCFA] sm:flex-none"
                >
                  <Compass className="h-4 w-4 text-[#087F73]" aria-hidden="true" />
                  <span>Use GPS</span>
                </button>
                <button
                  type="button"
                  onClick={() => onStartPick(pickMode === 'origin' ? null : 'origin')}
                  aria-pressed={pickMode === 'origin'}
                  className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border px-3 text-xs font-semibold sm:flex-none ${
                    pickMode === 'origin'
                      ? 'border-[#13B8A6] bg-[#13B8A6] text-[#102A43]'
                      : 'border-[#DCE4E9] bg-white text-[#102A43] hover:border-[#13B8A6] hover:bg-[#F4FCFA]'
                  }`}
                >
                  <MapPinned className="h-4 w-4" aria-hidden="true" />
                  <span>Drop origin pin</span>
                </button>
              </div>
            </div>

            <div className="flex justify-center -my-2">
              <button
                type="button"
                onClick={() => {
                  if (!origin || !dest) return;
                  onSelectOrigin(dest);
                  onSelectDest(origin);
                }}
                disabled={!origin || !dest}
                aria-label="Swap origin and destination"
                className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#DCE4E9] bg-white px-4 text-xs font-semibold text-[#52606D] shadow-sm hover:border-[#13B8A6] hover:text-[#087F73] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                Swap locations
              </button>
            </div>

            {/* Destination */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="travel-dest" className="text-sm font-semibold text-[#102A43]">
                  Destination
                </label>
                {dest && (
                  <button
                    type="button"
                    onClick={() => onSelectDest(null)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs font-semibold text-[#52606D] hover:bg-[#F1F5F9] hover:text-[#102A43]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear
                  </button>
                )}
              </div>
              <div className="relative">
                <MapPin
                  className="pointer-events-none absolute left-4 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-[#13B8A6]"
                  aria-hidden="true"
                />
                <select
                  id="travel-dest"
                  value={dest?.name || ''}
                  onChange={(e) => {
                    const found = destinationChoices.find((d) => d.name === e.target.value);
                    if (found) onSelectDest({ name: found.name, lat: found.lat, lng: found.lng });
                  }}
                  className="min-h-14 w-full min-w-0 appearance-none rounded-2xl border border-[#DCE4E9] bg-[#F8FAFC] py-3 pl-11 pr-4 text-sm text-[#102A43] outline-none focus:border-[#13B8A6] focus:ring-2 focus:ring-[#13B8A6]/20"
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
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onStartPick(pickMode === 'dest' ? null : 'dest')}
                  aria-pressed={pickMode === 'dest'}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold inline-flex items-center gap-1 min-h-[42px] ${
                    pickMode === 'dest'
                      ? 'border-[#13B8A6] bg-[#13B8A6] text-[#102A43]'
                      : 'border-[#DCE4E9] bg-white text-[#102A43] hover:border-[#13B8A6] hover:bg-[#F4FCFA]'
                  }`}
                >
                  <MapPinned className="h-4 w-4" aria-hidden="true" />
                  <span>Drop destination pin</span>
                </button>
              </div>
              <p className="text-xs leading-relaxed text-[#627586]">
                Choose a neighbourhood or listed hospital, or place a pin on the map. Address search is not connected.
              </p>
            </div>

            <button
              type="button"
              disabled={routeLoading || !origin || !dest}
              onClick={onComputeRoute}
              aria-busy={routeLoading}
              className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#13B8A6] px-4 py-3 text-sm font-bold text-[#102A43] shadow-sm transition-colors hover:bg-[#0FA895] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {routeLoading ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Comparing available routes…</span>
                </>
              ) : (
                <>
                  <Navigation className="h-4 w-4" aria-hidden="true" />
                  <span>Compare available routes</span>
                </>
              )}
            </button>
          </section>

          <section
            aria-label="Active corridor and route guidance"
            className="rounded-[28px] border border-[#102A43] bg-[#102A43] p-5 text-white shadow-sm sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#B9F5EC]">
                <Route className="h-4 w-4" aria-hidden="true" />
                Active corridor
              </div>
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold ${routeStatusClasses}`}
              >
                {routeStatus}
              </span>
            </div>
            <div className="mt-4 flex items-start gap-3">
              <MapPinned className="mt-0.5 h-5 w-5 shrink-0 text-[#13B8A6]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h2 className="break-words text-base font-bold">
                  {origin && dest ? `${origin.name} → ${dest.name}` : 'No corridor selected'}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#D4E1EA]">
                  {activeRoute?.found
                    ? `${selectedCandidate === 'lower_exposure' ? 'Lower estimated exposure candidate' : 'Fastest reference (unscreened)'}${
                        routeProfileMatches || !routeResult
                          ? ''
                          : ` · screened for ${VEHICLE_PROFILES[routeResult.vehicleType].label}`
                      }`
                    : routeResult && !routeResult.coverageSupported
                    ? routeResult.unsupportedReason || 'This corridor is outside supported road coverage.'
                    : routeResult && !safeRoute
                    ? routeResult.noSafeRouteReason || 'No screened route is available for this corridor.'
                    : 'Compare routes to see a corridor based on returned road-network data.'}
                </p>
              </div>
            </div>
            {activeRoute?.found && (
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1.5 font-semibold tabular-nums">
                  {activeRoute.distanceKm} km
                </span>
                <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1.5 font-semibold tabular-nums">
                  <Clock3 className="mr-1 inline h-3.5 w-3.5 text-[#B9F5EC]" aria-hidden="true" />
                  ~{activeRoute.etaMinutes} min
                </span>
                {selectedCandidate === 'fastest' && (
                  <span className="rounded-full bg-[#FEF3C7] px-3 py-1.5 font-semibold text-[#78350F]">
                    Unscreened reference
                  </span>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => setGuidanceOpen((open) => !open)}
              disabled={!activeRoute?.found}
              aria-expanded={guidanceOpen}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#13B8A6] px-4 py-3 text-sm font-bold text-[#102A43] transition-colors hover:bg-[#0FA895] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-[#D4E1EA] sm:w-auto"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              {guidanceOpen ? 'Hide route guidance' : 'View route guidance'}
            </button>
            {guidanceOpen && activeRoute?.found && (
              <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.07] p-4">
                <h3 className="text-sm font-semibold text-white">
                  {selectedCandidate === 'lower_exposure'
                    ? 'Lower-exposure candidate guidance'
                    : 'Fastest reference route details'}
                </h3>
                {activeRoute.turnHints.length > 0 ? (
                  <ol className="mt-3 space-y-2">
                    {activeRoute.turnHints.map((hint, idx) => (
                      <li key={`${idx}-${hint}`} className="flex items-start gap-2 text-xs text-[#E6EEF3]">
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#13B8A6] text-[10px] font-bold text-[#102A43]">
                          {idx + 1}
                        </span>
                        <span className="pt-0.5">{hint}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-2 text-xs leading-relaxed text-[#D4E1EA]">
                    Turn-by-turn hints were not included in the route response.
                  </p>
                )}
              </div>
            )}
          </section>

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
            <section className="space-y-4 rounded-[26px] border border-[#DCE4E9] bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#102A43]">Route comparison</h3>
                <StatusBadge
                  tone={telemetryToBadgeTone(routeResult.telemetry?.provenance?.status, offlineMode)}
                />
              </div>

              {!routeProfileMatches && (
                <div className="rounded-2xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-xs leading-relaxed text-[#78350F]">
                  This comparison was calculated for{' '}
                  <strong>{VEHICLE_PROFILES[routeResult.vehicleType].label}</strong>. Choose
                  “Compare available routes” to refresh it for the selected vehicle.
                </div>
              )}

              {(offlineMode ||
                routeResult.telemetry?.provenance?.status === 'stale' ||
                routeResult.telemetry?.provenance?.status === 'unavailable') && (
                <div className="rounded-2xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-xs leading-relaxed text-[#78350F]">
                  Calculated using stale, demo, or unavailable weather data — treat road exposure estimates with extra caution.
                </div>
              )}

              {(routeResult.excludedBlockedCount ?? 0) > 0 && (
                <div className="rounded-2xl border border-[#9DE5DA] bg-[#E8FBF7] px-4 py-3 text-xs text-[#115256] space-y-1">
                  <div className="font-semibold">
                    Excluded {routeResult.excludedBlockedCount} verified closed/blocked segment(s) from safe routing.
                  </div>
                </div>
              )}

              {routesIdentical && (
                <div className="rounded-2xl border border-[#DCE4E9] bg-[#F8FAFC] px-4 py-3 text-xs leading-relaxed text-[#52606D]">
                  No separate lower-exposure alternative diverged from the fastest candidate on the current covered arterial network.
                </div>
              )}

              {/* Candidate Switch Cards */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setSelectedCandidate('lower_exposure')}
                  aria-pressed={selectedCandidate === 'lower_exposure'}
                  className={`rounded-[20px] border p-4 text-left transition-colors ${
                    selectedCandidate === 'lower_exposure'
                      ? 'border-[#13B8A6] bg-[#E8FBF7] ring-1 ring-[#13B8A6]/35'
                      : 'border-[#DCE4E9] bg-[#F8FAFC] hover:border-[#9DE5DA]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#087F73]">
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
                  aria-pressed={selectedCandidate === 'fastest'}
                  className={`rounded-[20px] border p-4 text-left transition-colors ${
                    selectedCandidate === 'fastest'
                      ? 'border-[#102A43] bg-[#EEF3F7] ring-1 ring-[#102A43]/20'
                      : 'border-[#DCE4E9] bg-[#F8FAFC] hover:border-[#9AAEBD]'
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
                  <div className="rounded-2xl border border-[#FECACA] bg-[#FEE2E2] px-4 py-3 text-xs font-semibold leading-relaxed text-[#7F1D1D]">
                    {standardRoute.unscreenedWarning}
                  </div>
                )}

              {/* Honest Disclaimer */}
              <div className="rounded-2xl border border-[#FDE68A] bg-[#FEF3C7] px-4 py-3 text-xs leading-relaxed text-[#78350F]">
                <strong>Important:</strong> Lower estimated exposure does not guarantee road passability or dry tarmac. Street drainage capacity across unmapped corridors remains unknown.
              </div>

              {activeRoute && (
                <div className="space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#627586]">
                    Selected Route Details &amp; Highlights
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs font-mono tabular-nums">
                    <span className="rounded-full bg-[#F4F7FA] border border-[#DCE4E9] px-3 py-1.5">
                      Avg Risk: {activeRoute.avgRiskScore}/100
                    </span>
                    <span className="rounded-full bg-[#F4F7FA] border border-[#DCE4E9] px-3 py-1.5">
                      Exposure Cost: {activeRoute.maxExposureCost}
                    </span>
                    <span className="rounded-full bg-[#F4F7FA] border border-[#DCE4E9] px-3 py-1.5">
                      High-Hazard Segs: {activeRoute.highHazardSegments}
                    </span>
                  </div>

                  {activeRoute.warnings.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-[#7F1D1D] flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Observed &amp; high-exposure alerts
                      </div>
                      {activeRoute.warnings.slice(0, 4).map((w, idx) => (
                        <button
                          key={`${w.segmentName}-${idx}`}
                          type="button"
                          onClick={() => onMapInspect(w.lat, w.lng)}
                          className="w-full rounded-2xl border border-[#FECACA] bg-[#FEE2E2]/70 px-4 py-3 text-left text-xs leading-relaxed text-[#7F1D1D] hover:bg-[#FEE2E2]"
                        >
                          <div className="font-semibold">
                            {w.segmentName} ({w.evidenceStatus.toUpperCase()})
                          </div>
                          <div>{w.message}</div>
                        </button>
                      ))}
                    </div>
                  )}

                </div>
              )}

              <details className="border-t border-[#E5EBF0] pt-3">
                <summary className="cursor-pointer rounded-lg text-xs font-semibold text-[#52606D] hover:text-[#102A43]">
                  Screening assumptions and limitations
                </summary>
                <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#52606D]">
                  {routeResult.screeningAssumptions.map((assumption, idx) => (
                    <li key={`${idx}-${assumption}`}>{assumption}</li>
                  ))}
                </ul>
              </details>
            </section>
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
        <div className="min-w-0 space-y-3 lg:col-span-7">
          <div className="relative h-[380px] overflow-hidden rounded-[28px] border border-[#DCE4E9] bg-white shadow-sm sm:h-[480px] xl:h-[580px]">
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
            <details className="absolute bottom-3 left-3 z-20 hidden w-72 max-w-[calc(100%-1.5rem)] xl:block">
              <summary className="cursor-pointer list-none rounded-full border border-[#DCE4E9] bg-white/95 px-4 py-2 text-xs font-semibold text-[#102A43] shadow-lg backdrop-blur transition-colors hover:border-[#13B8A6] hover:text-[#087F73]">
                GIS Corridor &amp; Pin Legend
              </summary>
              <div className="mt-2 max-h-56 overflow-y-auto rounded-[20px] shadow-lg">
                <MapLegendPanel />
              </div>
            </details>
          </div>
          {explainData && <ExplainPopup data={explainData} onClose={onCloseExplain} />}
          <div className="xl:hidden">
            <MapLegendPanel />
          </div>
        </div>
      </div>
    </div>
  );
}
