'use client';

import React, { useState } from 'react';
import { GitCompareArrows, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import type { ScenarioCompareResponse } from '@shared/types';
import StormSimulator, { type SimSettings } from '@/components/StormSimulator';
import { compareWhatIfScenario } from '@/lib/api';

interface AdminWhatIfComparePanelProps {
  theme: 'dark' | 'light';
  sim: SimSettings;
  offlineMode: boolean;
  onChangeSim: (next: SimSettings) => void;
  onResetLive: () => void;
}

export default function AdminWhatIfComparePanel({
  theme,
  sim,
  offlineMode,
  onChangeSim,
  onResetLive,
}: AdminWhatIfComparePanelProps) {
  const isDark = theme === 'dark';
  const [durationHours, setDurationHours] = useState(4);
  const [interventionBoostPct, setInterventionBoostPct] = useState(0);
  const [loading, setLoading] = useState(false);
  const [comparison, setComparison] = useState<ScenarioCompareResponse | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const runCompare = async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res = await compareWhatIfScenario({
        rainfallMmHr: sim.rainfallMmHr,
        rainfallDurationHours: durationHours,
        tideHeightM: sim.tideHeightM,
        drainageEfficiencyPct: sim.drainageEfficiencyPct,
        drainInterventionBoostPct: interventionBoostPct,
        offlineMode,
      });
      setComparison(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Scenario compare failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <StormSimulator sim={sim} onChange={onChangeSim} onResetLive={onResetLive} theme={theme} />

      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl space-y-3 ${
          isDark
            ? 'bg-slate-950/85 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <GitCompareArrows className="w-4 h-4 text-violet-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider">
              What-If Delta Comparison
            </h3>
          </div>
          <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40">
            SIMULATED
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div>
            <div className="flex justify-between mb-1">
              <span className="opacity-75">Duration</span>
              <span className="font-mono font-semibold text-sky-400">{durationHours}h</span>
            </div>
            <input
              type="range"
              min={1}
              max={12}
              step={1}
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
              className="w-full hud-slider"
            />
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <span className="opacity-75">Drain Boost</span>
              <span className="font-mono font-semibold text-emerald-400">
                +{interventionBoostPct}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              step={5}
              value={interventionBoostPct}
              onChange={(e) => setInterventionBoostPct(Number(e.target.value))}
              className="w-full hud-slider"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={runCompare}
          className="w-full py-2 rounded-xl bg-violet-500 hover:bg-violet-400 text-slate-950 font-semibold text-xs disabled:opacity-60 transition-colors"
        >
          {loading ? 'Running Baseline vs Scenario...' : 'Compare Baseline vs Scenario'}
        </button>

        {errMsg && <div className="text-xs text-red-400">{errMsg}</div>}

        {comparison && (
          <div className="pt-2 border-t border-slate-800/70 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded-xl bg-slate-900/75 border border-slate-800">
                <div className="text-[10px] opacity-65 uppercase">Avg Road Risk Delta</div>
                <div
                  className={`font-mono text-sm font-bold flex items-center gap-1 mt-0.5 ${
                    comparison.delta.avgRiskDelta > 0 ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {comparison.delta.avgRiskDelta > 0 ? (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {comparison.delta.avgRiskDelta > 0 ? '+' : ''}
                    {comparison.delta.avgRiskDelta} pts
                  </span>
                </div>
                <div className="text-[10px] font-mono opacity-65">
                  {comparison.baselineSummary.avgRiskScore} →{' '}
                  {comparison.scenarioSummary.avgRiskScore}/100
                </div>
              </div>

              <div className="p-2 rounded-xl bg-slate-900/75 border border-slate-800">
                <div className="text-[10px] opacity-65 uppercase">High-Risk Corridors</div>
                <div
                  className={`font-mono text-sm font-bold mt-0.5 ${
                    comparison.delta.highRiskSegmentsDelta > 0
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {comparison.delta.highRiskSegmentsDelta > 0 ? '+' : ''}
                  {comparison.delta.highRiskSegmentsDelta} segs
                </div>
                <div className="text-[10px] font-mono opacity-65">
                  Severe Δ: {comparison.delta.severeSegmentsDelta > 0 ? '+' : ''}
                  {comparison.delta.severeSegmentsDelta}
                </div>
              </div>
            </div>

            <div className="space-y-1 text-[10px] opacity-80">
              <div className="font-semibold uppercase tracking-wider opacity-65">
                Changed Parameters
              </div>
              {comparison.variablesChanged.map((v, i) => (
                <div key={i} className="font-mono">
                  • {v}
                </div>
              ))}
            </div>

            {comparison.topWardDeltas.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider opacity-65">
                  Top Ward Shifts
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {comparison.topWardDeltas.slice(0, 4).map((w) => (
                    <div
                      key={w.ward}
                      className="px-2 py-1 rounded-lg bg-slate-900/70 border border-slate-800 flex items-center justify-between text-[10px] font-mono"
                    >
                      <span>Ward {w.ward}</span>
                      <span className={w.delta > 0 ? 'text-red-400' : 'text-emerald-400'}>
                        {w.delta > 0 ? '+' : ''}
                        {w.delta}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
