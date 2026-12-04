'use client';

import React from 'react';
import {
  Navigation,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Crosshair,
} from 'lucide-react';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_QUICK_ORIGINS,
  VEHICLE_PROFILES,
  type VehicleType,
} from '@shared/constants';
import type { RouteResponse } from '@shared/types';

interface RoutePlannerPanelProps {
  theme: 'dark' | 'light';
  vehicleType: VehicleType;
  onVehicleChange: (v: VehicleType) => void;
  origin: { name: string; lat: number; lng: number };
  dest: { name: string; lat: number; lng: number };
  onSelectOrigin: (o: { name: string; lat: number; lng: number }) => void;
  onSelectDest: (d: { name: string; lat: number; lng: number }) => void;
  onStartPick: (mode: 'origin' | 'dest') => void;
  onComputeRoute: () => void;
  routeResult: RouteResponse | null;
  loading: boolean;
}

const VEHICLE_ORDER: VehicleType[] = [
  'pedestrian',
  'two_wheeler',
  'sedan',
  'suv',
  'ambulance',
  'fire_truck',
];

export default function RoutePlannerPanel({
  theme,
  vehicleType,
  onVehicleChange,
  origin,
  dest,
  onSelectOrigin,
  onSelectDest,
  onStartPick,
  onComputeRoute,
  routeResult,
  loading,
}: RoutePlannerPanelProps) {
  const isDark = theme === 'dark';
  const profile = VEHICLE_PROFILES[vehicleType];

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl transition-colors ${
        isDark
          ? 'bg-slate-950/78 border-slate-800/80 text-slate-100'
          : 'bg-white/85 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Navigation className="w-4 h-4 text-cyan-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider">
            Hazard-Aware Screening Route
          </h2>
        </div>
        <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
          {profile.shortLabel} Proxy ~{profile.maxSafeDepthCm}cm
        </span>
      </div>

      {/* Vehicle Profile Selector */}
      <div className="grid grid-cols-3 gap-1.5 mb-3">
        {VEHICLE_ORDER.map((vKey) => {
          const vp = VEHICLE_PROFILES[vKey];
          const active = vehicleType === vKey;
          return (
            <button
              key={vKey}
              type="button"
              onClick={() => onVehicleChange(vKey)}
              className={`px-2 py-1.5 rounded-xl border text-left transition-all ${
                active
                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 shadow-sm'
                  : isDark
                  ? 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="text-[11px] font-semibold leading-tight">{vp.shortLabel}</div>
              <div className="font-mono text-[10px] opacity-70">{vp.maxSafeDepthCm} cm</div>
            </button>
          );
        })}
      </div>

      {/* Origin & Destination Pickers */}
      <div className="space-y-2 mb-3">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Select Origin"
            value={origin.name}
            onChange={(e) => {
              const found = MUMBAI_QUICK_ORIGINS.find((q) => q.name === e.target.value);
              if (found) onSelectOrigin({ name: found.name, lat: found.lat, lng: found.lng });
            }}
            className={`flex-1 rounded-xl px-2.5 py-2 text-xs border outline-none ${
              isDark
                ? 'bg-slate-900/90 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {MUMBAI_QUICK_ORIGINS.map((q) => (
              <option key={q.id} value={q.name}>
                From: {q.name}
              </option>
            ))}
            {!MUMBAI_QUICK_ORIGINS.some((q) => q.name === origin.name) && (
              <option value={origin.name}>From: {origin.name}</option>
            )}
          </select>
          <button
            type="button"
            onClick={() => onStartPick('origin')}
            title="Pick Origin on Map"
            className={`p-2 rounded-xl border ${
              isDark
                ? 'bg-slate-900 border-slate-800 hover:border-cyan-500/60 text-emerald-400'
                : 'bg-slate-100 border-slate-200 text-emerald-600'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Select Destination"
            value={dest.name}
            onChange={(e) => {
              const foundHosp = MUMBAI_HOSPITALS_META.find((h) => h.name === e.target.value);
              const foundLandmark = MUMBAI_QUICK_ORIGINS.find((q) => q.name === e.target.value);
              const item = foundHosp || foundLandmark;
              if (item) onSelectDest({ name: item.name, lat: item.lat, lng: item.lng });
            }}
            className={`flex-1 rounded-xl px-2.5 py-2 text-xs border outline-none ${
              isDark
                ? 'bg-slate-900/90 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <optgroup label="Major Mumbai Hospitals">
              {MUMBAI_HOSPITALS_META.map((h) => (
                <option key={h.id} value={h.name}>
                  To: {h.name} ({h.ward})
                </option>
              ))}
            </optgroup>
            <optgroup label="Mumbai Landmarks">
              {MUMBAI_QUICK_ORIGINS.map((q) => (
                <option key={q.id} value={q.name}>
                  To: {q.name}
                </option>
              ))}
            </optgroup>
            {!MUMBAI_HOSPITALS_META.some((h) => h.name === dest.name) &&
              !MUMBAI_QUICK_ORIGINS.some((q) => q.name === dest.name) && (
                <option value={dest.name}>To: {dest.name}</option>
              )}
          </select>
          <button
            type="button"
            onClick={() => onStartPick('dest')}
            title="Pick Destination on Map"
            className={`p-2 rounded-xl border ${
              isDark
                ? 'bg-slate-900 border-slate-800 hover:border-cyan-500/60 text-sky-400'
                : 'bg-slate-100 border-slate-200 text-sky-600'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={onComputeRoute}
        disabled={loading}
        className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-500 hover:from-cyan-400 hover:to-sky-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 disabled:opacity-60 transition-all"
      >
        <span>{loading ? 'Comparing Routes...' : 'Compare Shortest vs Lower-Risk Candidate'}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </button>

      {routeResult && !routeResult.coverageSupported && (
        <div className="mt-3 p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs">
          {routeResult.unsupportedReason || 'Location lies outside mapped road coverage.'}
        </div>
      )}

      {routeResult && routeResult.coverageSupported && !routeResult.safeRoute && (
        <div className="mt-3 p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-xs space-y-1">
          <div className="font-bold">
            {routeResult.noSafeRouteReason ||
              'No safe route found with currently available road information.'}
          </div>
          {routeResult.standardRoute && (
            <div className="text-amber-200">
              {routeResult.standardRoute.unscreenedWarning ||
                'Not safety-screened — closures or hazards may make this route unsafe.'}
            </div>
          )}
        </div>
      )}

      {routeResult && routeResult.coverageSupported && routeResult.safeRoute && routeResult.standardRoute && (
        <div className="mt-3 pt-3 border-t border-slate-800/70 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl p-2.5 bg-cyan-500/12 border border-cyan-500/35">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-cyan-300 font-semibold">
                <span>Lower-Risk Candidate</span>
                {routeResult.safeRoute.meetsScreeningCriteria ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                )}
              </div>
              <div className="font-mono text-sm font-bold mt-1">
                {routeResult.safeRoute.etaMinutes} min • {routeResult.safeRoute.distanceKm} km
              </div>
              <div className="font-mono text-[10px] text-emerald-400 mt-0.5">
                Peak Risk: {routeResult.safeRoute.maxRiskScore}/100 • Exp:{' '}
                {routeResult.safeRoute.maxExposureCost}
              </div>
            </div>

            <div
              className={`rounded-xl p-2.5 border ${
                isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider opacity-70 font-semibold">
                <span>Shortest Path</span>
                {routeResult.standardRoute.highHazardSegments > 0 && (
                  <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                )}
              </div>
              <div className="font-mono text-sm font-bold mt-1">
                {routeResult.standardRoute.etaMinutes} min •{' '}
                {routeResult.standardRoute.distanceKm} km
              </div>
              <div
                className={`font-mono text-[10px] mt-0.5 ${
                  routeResult.standardRoute.highHazardSegments > 0
                    ? 'text-red-400'
                    : 'opacity-70'
                }`}
              >
                Peak Risk: {routeResult.standardRoute.maxRiskScore}/100 • Exp:{' '}
                {routeResult.standardRoute.maxExposureCost}
              </div>
            </div>
          </div>

          {routeResult.comparison.riskScoreReduction > 0 && (
            <div className="px-2.5 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-[11px] text-emerald-300">
              Candidate detour reduces peak risk by{' '}
              <span className="font-mono font-bold">
                {routeResult.comparison.riskScoreReduction} pts
              </span>{' '}
              (exposure -{routeResult.comparison.exposureCostReduction}) &amp; avoids{' '}
              <span className="font-mono font-bold">
                {routeResult.comparison.avoidedHighHazardSegments}
              </span>{' '}
              high-hazard segment(s) (+{routeResult.comparison.detourExtraKm} km).
            </div>
          )}

          <div className="px-2.5 py-1.5 rounded-xl bg-slate-900/60 border border-slate-800/80 text-[10px] space-y-0.5">
            <div className="opacity-75 font-mono">
              UTM 43N Snap: origin {routeResult.originSnapMeters.toFixed(0)}m • dest{' '}
              {routeResult.destSnapMeters.toFixed(0)}m
              {(routeResult.originSnapMeters > 350 || routeResult.destSnapMeters > 350) && (
                <span className="text-amber-300 font-semibold"> (arterial snap)</span>
              )}
            </div>
            {routeResult.safeRoute.uncertainDrainageSegments > 0 && (
              <div className="text-amber-300">
                {routeResult.safeRoute.uncertainDrainageSegments} segment(s) lack local SWD capacity
                data (+8.0 exposure buffer applied).
              </div>
            )}
            {routeResult.safeRoute.staleDataSegments > 0 && (
              <div className="text-amber-300">
                {routeResult.safeRoute.staleDataSegments} segment(s) evaluated with stale/offline weather.
              </div>
            )}
            {routeResult.safeRoute.corroboratedSegments > 0 && (
              <div className="text-orange-300">
                Encounters {routeResult.safeRoute.corroboratedSegments} corroborated/verified segment(s).
              </div>
            )}
          </div>

          <div className="space-y-1 max-h-24 overflow-y-auto glass-scroll pr-1">
            {routeResult.safeRoute.turnHints.map((hint, i) => (
              <div key={i} className="text-[11px] opacity-80 flex items-start gap-1.5">
                <span className="font-mono text-cyan-400 text-[10px] mt-0.5">0{i + 1}</span>
                <span>{hint}</span>
              </div>
            ))}
          </div>

          <div className="text-[10px] opacity-60 leading-snug">
            {routeResult.screeningAssumptions?.[2] ||
              'Hazard-aware screening route only — NOT an absolute guarantee of road passability.'}
          </div>
        </div>
      )}
    </div>
  );
}
