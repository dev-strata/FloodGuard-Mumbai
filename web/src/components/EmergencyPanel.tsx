'use client';

import React from 'react';
import { Ambulance, Hospital, AlertOctagon, MapPin } from 'lucide-react';
import type { MedicalIsolationResponse } from '@shared/types';
import VolunteerRegistration from './VolunteerRegistration';

interface EmergencyPanelProps {
  theme: 'dark' | 'light';
  isolation: MedicalIsolationResponse | null;
  onFocusPoint: (lat: number, lng: number) => void;
}

export default function EmergencyPanel({
  theme,
  isolation,
  onFocusPoint,
}: EmergencyPanelProps) {
  const isDark = theme === 'dark';

  if (!isolation) {
    return (
      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl space-y-3 ${
          isDark
            ? 'bg-slate-950/78 border-slate-800/80 text-slate-300'
            : 'bg-white/85 border-slate-200 text-slate-700'
        }`}
      >
        <div>Loading medical reachability graph...</div>
        <VolunteerRegistration theme={theme} />
      </div>
    );
  }

  const { summary, hospitals, isolationZones, standbyPins } = isolation;

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl space-y-3 ${
        isDark
          ? 'bg-slate-950/80 border-slate-800/80 text-slate-100'
          : 'bg-white/88 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Ambulance className="w-4 h-4 text-red-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider">
            Medical Access Screening
          </h2>
        </div>
        <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/35">
          ALS Screening
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl p-2 bg-emerald-500/12 border border-emerald-500/30">
          <div className="text-[10px] opacity-70 uppercase">Accessible</div>
          <div className="font-mono text-base font-bold text-emerald-400">
            {summary.accessibleHospitals}/{summary.totalHospitals}
          </div>
        </div>
        <div className="rounded-xl p-2 bg-amber-500/12 border border-amber-500/30">
          <div className="text-[10px] opacity-70 uppercase">Restricted</div>
          <div className="font-mono text-base font-bold text-amber-400">
            {summary.restrictedHospitals}
          </div>
        </div>
        <div className="rounded-xl p-2 bg-red-500/15 border border-red-500/35">
          <div className="text-[10px] opacity-70 uppercase">Iso Zones</div>
          <div className="font-mono text-base font-bold text-red-400">
            {summary.isolatedZonesCount}
          </div>
        </div>
      </div>

      {summary.estimatedCitizensInDelayedZones > 0 && (
        <div className="px-3 py-2 rounded-xl bg-red-500/14 border border-red-500/35 text-xs flex items-center justify-between">
          <span className="text-red-200">Est. catchment exposure (Census 2011)</span>
          <span className="font-mono font-bold text-red-300">
            ~{(summary.estimatedCitizensInDelayedZones / 1000).toFixed(0)}k
          </span>
        </div>
      )}

      <div
        className={`p-2 rounded-xl border text-[10px] space-y-0.5 leading-snug ${
          isDark ? 'bg-slate-900/60 border-slate-800/80' : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div className="font-semibold text-sky-300">
          Population Source: {isolation.populationSource}
        </div>
        <div className="opacity-70">{isolation.populationMethodology}</div>
        {isolation.disclaimer && (
          <div className="text-amber-200/85 pt-0.5">{isolation.disclaimer}</div>
        )}
      </div>

      {/* Isolation Zones */}
      {isolationZones.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center gap-1">
            <AlertOctagon className="w-3 h-3 text-red-400" />
            Delayed / Cut-off Basins
          </div>
          <div className="max-h-36 overflow-y-auto glass-scroll space-y-1.5 pr-1">
            {isolationZones.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => onFocusPoint(z.centerLat, z.centerLng)}
                className={`w-full text-left p-2 rounded-xl border transition-colors ${
                  isDark
                    ? 'bg-slate-900/75 border-slate-800 hover:border-red-500/50'
                    : 'bg-slate-50 border-slate-200 hover:border-red-400'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="truncate">{z.name}</span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">
                    Ward {z.ward}
                  </span>
                </div>
                <div className="text-[11px] opacity-70 mt-0.5">{z.reason}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Recommended 108 Standby Staging */}
      {standbyPins.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center gap-1">
            <MapPin className="w-3 h-3 text-sky-400" />
            Candidate Staging Locations (Simulated)
          </div>
          <div className="max-h-28 overflow-y-auto glass-scroll space-y-1.5 pr-1">
            {standbyPins.slice(0, 5).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onFocusPoint(p.lat, p.lng)}
                className={`w-full text-left p-2 rounded-xl border transition-colors ${
                  isDark
                    ? 'bg-sky-500/10 border-sky-500/25 hover:border-sky-400'
                    : 'bg-sky-50 border-sky-200'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-sky-300">
                  <span>{p.label || 'Candidate Staging Location (Simulated)'}</span>
                  <span className="font-mono text-[10px]">
                    {p.callsign} • Ward {p.targetWard}
                  </span>
                </div>
                <div className="text-[11px] opacity-80 mt-0.5 leading-snug">{p.reason}</div>
                {p.screeningCriteria && (
                  <div className="text-[9px] font-mono text-sky-200/70 mt-0.5">
                    {p.screeningCriteria}
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Hospital Reachability List */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center gap-1">
          <Hospital className="w-3 h-3 text-emerald-400" />
          Hospital Approach Status
        </div>
        <div className="max-h-36 overflow-y-auto glass-scroll space-y-1 pr-1">
          {hospitals.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => onFocusPoint(h.lat, h.lng)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs border ${
                isDark
                  ? 'bg-slate-900/60 border-slate-800/80 hover:border-slate-700'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <span className="truncate font-medium">{h.name}</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded uppercase ${
                  h.isolationSeverity === 'isolated'
                    ? 'bg-red-500/20 text-red-300'
                    : h.isolationSeverity === 'restricted'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {h.nearestPassableEtaMins ? `${h.nearestPassableEtaMins}m` : h.isolationSeverity}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Volunteer Registration Section */}
      <VolunteerRegistration theme={theme} />
    </div>
  );
}