'use client';

import React from 'react';
import { Building2, Siren, Droplets, Waves } from 'lucide-react';
import type { CivicPlaybookResponse } from '@shared/types';

const COASTAL_OUTFALLS = [
  { name: 'Haji Ali Sluice & Pump', ward: 'G/S', lat: 18.9827, lng: 72.8124 },
  { name: 'Cleveland Bunder Outfall', ward: 'G/S', lat: 19.0070, lng: 72.8155 },
  { name: 'Gazdhar Bandh Pumping Stn', ward: 'H/W', lat: 19.0706, lng: 72.8369 },
  { name: 'Mithi River BKC Floodgate', ward: 'H/E', lat: 19.0653, lng: 72.8682 },
  { name: 'Love Grove Worli Outfall', ward: 'G/S', lat: 18.9935, lng: 72.8110 },
  { name: 'Britannia Hindmata Sump', ward: 'F/S', lat: 19.0076, lng: 72.8424 },
];

interface CivicPlaybookPanelProps {
  theme: 'dark' | 'light';
  playbook: CivicPlaybookResponse | null;
  onFocusPoint: (lat: number, lng: number) => void;
}

export default function CivicPlaybookPanel({
  theme,
  playbook,
  onFocusPoint,
}: CivicPlaybookPanelProps) {
  const isDark = theme === 'dark';

  if (!playbook) {
    return (
      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl ${
          isDark
            ? 'bg-slate-950/78 border-slate-800/80 text-slate-300'
            : 'bg-white/85 border-slate-200 text-slate-700'
        }`}
      >
        Generating BMC Ward Action Playbook...
      </div>
    );
  }

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl space-y-3 ${
        isDark
          ? 'bg-slate-950/80 border-slate-800/80 text-slate-100'
          : 'bg-white/88 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-amber-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider">
            Recommended Playbooks
          </h2>
        </div>
        <span
          className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-semibold ${
            playbook.alertLevel === 'RED_ALERT_TIDAL_LOCK'
              ? 'bg-red-500/20 text-red-300 border border-red-500/40'
              : playbook.alertLevel === 'ORANGE_ALERT'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
          }`}
        >
          {playbook.alertLevel.replaceAll('_', ' ')}
        </span>
      </div>

      {playbook.disclaimer && (
        <div className="px-2.5 py-2 rounded-xl bg-amber-500/12 border border-amber-500/35 text-[10px] text-amber-200 leading-snug">
          {playbook.disclaimer}
        </div>
      )}

      {/* Priority Dispatch Actions */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center gap-1">
          <Siren className="w-3 h-3 text-amber-400" />
          Rule-Backed Directives ({playbook.actions.length})
        </div>
        <div className="max-h-60 overflow-y-auto glass-scroll space-y-2 pr-1">
          {playbook.actions.length === 0 ? (
            <div className="text-xs opacity-70 p-2">
              All monitored basins are within normal stormwater capacity.
            </div>
          ) : (
            playbook.actions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onFocusPoint(act.lat, act.lng)}
                className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                  isDark
                    ? 'bg-slate-900/75 border-slate-800 hover:border-amber-500/50'
                    : 'bg-slate-50 border-slate-200 hover:border-amber-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-bold ${
                      act.priority === 'P0'
                        ? 'bg-red-500 text-white'
                        : act.priority === 'P1'
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-sky-500/25 text-sky-300'
                    }`}
                  >
                    {act.priority} • Ward {act.ward}
                  </span>
                  <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/35">
                    SIMULATED
                  </span>
                </div>
                <div className="text-xs font-semibold mt-1">{act.title}</div>
                <div className="text-[11px] opacity-80">{act.targetLocation}</div>
                <div className="text-[10px] text-amber-300/90 mt-1 font-medium">
                  Suggested: {act.recommendedUnits}
                </div>
                <div className="mt-1.5 pt-1.5 border-t border-slate-800/70 space-y-0.5 text-[10px]">
                  <div className="text-sky-300">
                    <span className="opacity-65">Rule: </span>
                    {act.triggerRule}
                  </div>
                  <div className="opacity-75">
                    <span className="opacity-65">Evidence: </span>
                    {act.supportingEvidence}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Tidal Lock Outfall Statuses */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center justify-between">
          <span className="flex items-center gap-1">
            <Waves className="w-3 h-3 text-red-400" />
            Tidal Lock Outfall Statuses
          </span>
          <span className="font-mono text-[10px]">
            {playbook.telemetry.tideHeightM !== null
              ? `${playbook.telemetry.tideHeightM.toFixed(2)}m`
              : 'Tide N/A'}{' '}
            {playbook.telemetry.tidalLockActive ? 'LOCKED' : 'FREE'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {COASTAL_OUTFALLS.map((o) => {
            const locked = playbook.telemetry.tidalLockActive;
            return (
              <button
                key={o.name}
                type="button"
                onClick={() => onFocusPoint(o.lat, o.lng)}
                className={`text-left p-2 rounded-xl border transition-colors ${
                  locked
                    ? 'bg-red-500/12 border-red-500/35 hover:border-red-400'
                    : isDark
                    ? 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="text-[11px] font-semibold truncate">{o.name}</div>
                <div className="flex items-center justify-between mt-0.5 text-[10px] font-mono">
                  <span className="opacity-65">Ward {o.ward}</span>
                  <span className={locked ? 'text-red-400 font-bold' : 'text-emerald-400'}>
                    {locked ? 'FORCED PUMP' : 'GRAVITY OK'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ward Readiness Matrix */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 flex items-center gap-1">
          <Droplets className="w-3 h-3 text-sky-400" />
          Dewatering Pump Allocations by Ward
        </div>
        <div className="grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto glass-scroll pr-1">
          {playbook.wardReadiness.slice(0, 6).map((w) => (
            <div
              key={w.ward}
              className={`p-2 rounded-xl border text-xs ${
                isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold">Ward {w.ward}</span>
                <span
                  className={`font-mono text-[11px] font-bold ${
                    w.riskScore >= 70
                      ? 'text-red-400'
                      : w.riskScore >= 40
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {w.riskScore}
                </span>
              </div>
              <div className="text-[10px] opacity-65 font-mono mt-0.5">
                Pumps {w.pumpUtilizationPct}% • {w.activeHotspots} basin(s)
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
