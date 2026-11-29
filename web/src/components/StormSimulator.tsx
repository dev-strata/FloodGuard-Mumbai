'use client';

import React from 'react';
import { CloudRain, Waves, Gauge, RotateCcw, Zap } from 'lucide-react';

export interface SimSettings {
  enabled: boolean;
  rainfallMmHr: number;
  tideHeightM: number;
  drainageEfficiencyPct: number;
}

interface StormSimulatorProps {
  sim: SimSettings;
  onChange: (next: SimSettings) => void;
  onResetLive: () => void;
  theme: 'dark' | 'light';
}

const PRESETS = [
  { label: 'Moderate Shower', rain: 28, tide: 3.1, eff: 88 },
  { label: 'Heavy Monsoon', rain: 75, tide: 4.15, eff: 74 },
  { label: '26-July Cloudburst + Tidal Lock', rain: 120, tide: 4.82, eff: 58 },
];

export default function StormSimulator({
  sim,
  onChange,
  onResetLive,
  theme,
}: StormSimulatorProps) {
  const isDark = theme === 'dark';
  const tidalLock = sim.tideHeightM >= 4.2;

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl transition-colors ${
        isDark
          ? 'bg-slate-950/78 border-slate-800/80 text-slate-100'
          : 'bg-white/85 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-sky-400" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Storm &amp; Tide Simulator
          </span>
        </div>
        {sim.enabled ? (
          <button
            type="button"
            onClick={onResetLive}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            Reset Live
          </button>
        ) : (
          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
            LIVE SYNC
          </span>
        )}
      </div>

      {/* Quick Scenario Presets */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() =>
              onChange({
                enabled: true,
                rainfallMmHr: p.rain,
                tideHeightM: p.tide,
                drainageEfficiencyPct: p.eff,
              })
            }
            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all ${
              sim.enabled &&
              sim.rainfallMmHr === p.rain &&
              Math.abs(sim.tideHeightM - p.tide) < 0.05
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
                : isDark
                ? 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700'
                : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200/70'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Sliders */}
      <div className="space-y-2.5">
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="flex items-center gap-1.5 opacity-80">
              <CloudRain className="w-3.5 h-3.5 text-sky-400" />
              Rainfall Intensity
            </span>
            <span className="font-mono font-semibold text-sky-400">
              {sim.rainfallMmHr.toFixed(0)} mm/hr
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={160}
            step={5}
            value={sim.rainfallMmHr}
            onChange={(e) =>
              onChange({ ...sim, enabled: true, rainfallMmHr: Number(e.target.value) })
            }
            className="w-full hud-slider"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="flex items-center gap-1.5 opacity-80">
              <Waves className="w-3.5 h-3.5 text-amber-400" />
              Arabian Sea Tide
            </span>
            <span
              className={`font-mono font-semibold ${
                tidalLock ? 'text-red-400' : 'text-amber-400'
              }`}
            >
              {sim.tideHeightM.toFixed(2)} m {tidalLock ? '• LOCK' : ''}
            </span>
          </div>
          <input
            type="range"
            min={1.2}
            max={5.1}
            step={0.05}
            value={sim.tideHeightM}
            onChange={(e) =>
              onChange({ ...sim, enabled: true, tideHeightM: Number(e.target.value) })
            }
            className="w-full hud-slider"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="flex items-center gap-1.5 opacity-80">
              <Gauge className="w-3.5 h-3.5 text-emerald-400" />
              SWD Drainage Efficiency
            </span>
            <span className="font-mono font-semibold text-emerald-400">
              {sim.drainageEfficiencyPct}%
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={100}
            step={5}
            value={sim.drainageEfficiencyPct}
            onChange={(e) =>
              onChange({
                ...sim,
                enabled: true,
                drainageEfficiencyPct: Number(e.target.value),
              })
            }
            className="w-full hud-slider"
          />
        </div>
      </div>
    </div>
  );
}
