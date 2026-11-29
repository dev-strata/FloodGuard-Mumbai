'use client';

import React from 'react';
import { X, Waves, ShieldCheck, Info, AlertCircle } from 'lucide-react';
import { SEVERITY_COLORS } from '@shared/constants';
import type { ExplainResponse } from '@shared/types';

interface ExplainPopupProps {
  data: ExplainResponse;
  onClose: () => void;
  theme: 'dark' | 'light';
}

const RISK_LABEL: Record<string, string> = {
  low: 'Low Risk',
  moderate: 'Moderate Risk',
  high: 'High Risk',
  severe: 'Severe Risk',
};

const EVIDENCE_LABEL: Record<string, { label: string; cls: string }> = {
  predicted_risk: { label: 'Model Prediction Only', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  reported: { label: 'Reported (Unverified)', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35' },
  corroborated: { label: 'Multi-Report Corroborated', cls: 'bg-orange-500/20 text-orange-300 border-orange-500/40' },
  verified: { label: 'Operator Verified', cls: 'bg-red-500/20 text-red-300 border-red-500/40' },
};

export default function ExplainPopup({ data, onClose, theme }: ExplainPopupProps) {
  const isDark = theme === 'dark';
  const sevStyle = SEVERITY_COLORS[data.severity];
  const evBadge = EVIDENCE_LABEL[data.evidenceStatus] || EVIDENCE_LABEL.predicted_risk;

  return (
    <div
      className={`pointer-events-auto w-80 sm:w-96 rounded-2xl border backdrop-blur-2xl p-4 shadow-2xl ${
        isDark
          ? 'bg-slate-950/90 border-slate-700/80 text-slate-100'
          : 'bg-white/94 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
              style={{
                backgroundColor: sevStyle.bg,
                color: sevStyle.text,
                border: `1px solid ${sevStyle.border}`,
              }}
            >
              {RISK_LABEL[data.riskCategory] || sevStyle.label}
            </span>
            <span className="text-[11px] font-mono opacity-70">Ward {data.ward}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/70 text-slate-300">
              {data.modelVersion}
            </span>
            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${evBadge.cls}`}>
              {evBadge.label}
            </span>
            {data.isSimulatedCorrelation && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40">
                Simulated Sensor Overlap
              </span>
            )}
          </div>
          <h3 className="text-sm font-semibold mt-1.5 leading-snug">{data.targetName}</h3>
          <div className="text-[10px] font-mono opacity-60">
            Structure: {data.structureClass.replaceAll('_', ' ')} • Snap {data.snapDistanceM.toFixed(0)}m
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg opacity-60 hover:opacity-100 hover:bg-slate-800/40"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Heuristic Risk Index + Data Quality + Terrain Proxy */}
      <div className="grid grid-cols-3 gap-2 mt-3">
        <div
          className={`rounded-xl p-2 border ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="text-[10px] opacity-60 uppercase">Risk Index</div>
          <div className="font-mono text-base font-bold mt-0.5" style={{ color: sevStyle.text }}>
            {data.riskScore.toFixed(0)}/100
          </div>
        </div>
        <div
          className={`rounded-xl p-2 border ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="text-[10px] opacity-60 uppercase flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> Data Quality
          </div>
          <div className="font-mono text-xs font-bold mt-1 uppercase text-sky-400">
            {data.dataQualityLevel}
          </div>
          <div className="text-[9px] font-mono opacity-65 uppercase leading-tight">
            {data.dataFreshness}
            {(data.telemetry?.provenance?.dataTimestamp || data.predictionTime) && (
              <>
                {' '}
                •{' '}
                {new Date(
                  data.telemetry?.provenance?.dataTimestamp || data.predictionTime
                ).toLocaleTimeString('en-IN', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })}{' '}
                IST
              </>
            )}
          </div>
        </div>
        <div
          className={`rounded-xl p-2 border ${
            isDark ? 'bg-slate-900/70 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <div className="text-[10px] opacity-60 uppercase">Proxies</div>
          <div className="font-mono text-[11px] font-bold mt-1">
            {data.handProxyM.toFixed(1)}m / {data.imperviousnessProxyPct.toFixed(0)}%
          </div>
          <div className="text-[9px] opacity-60">HANDp / Imp</div>
        </div>
      </div>

      <p className="text-xs opacity-80 mt-3 leading-relaxed flex items-start gap-1.5">
        <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
        <span>{data.summaryText}</span>
      </p>

      {/* Factor Breakdown */}
      <div className="mt-3 space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60">
          Contributing Factors ({data.forecastHorizon} Horizon)
        </div>
        {data.factors.map((f) => (
          <div key={f.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-medium">{f.label}</span>
              <span className="font-mono text-[10px] text-sky-400 text-right">{f.value}</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800/60 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-amber-400"
                style={{ width: `${Math.min(100, Math.max(6, f.impactPct))}%` }}
              />
            </div>
            <div className="text-[10px] opacity-60">{f.description}</div>
          </div>
        ))}
      </div>

      {data.missingInputs && data.missingInputs.length > 0 && (
        <div className="mt-3 px-2.5 py-2 rounded-xl bg-amber-500/12 border border-amber-500/30 text-amber-200 text-[10px] flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Missing/Uncertain inputs: {data.missingInputs.join(', ').replaceAll('_', ' ')}
          </span>
        </div>
      )}

      {data.tidalLockActive && (
        <div className="mt-2 flex items-center gap-2 px-2.5 py-2 rounded-xl bg-red-500/15 border border-red-500/35 text-red-300 text-[11px]">
          <Waves className="w-4 h-4 shrink-0" />
          <span>Coastal sea-level context elevated — gravity outfall slowdown possible (model context only).</span>
        </div>
      )}
    </div>
  );
}
