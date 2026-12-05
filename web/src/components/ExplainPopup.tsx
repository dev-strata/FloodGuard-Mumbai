'use client';

import React from 'react';
import { X, Waves, ShieldCheck, Info, AlertCircle, MapPin } from 'lucide-react';
import type { ExplainResponse } from '@shared/types';
import {
  RiskIndicator,
  StatusBadge,
  evidenceToBadgeTone,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';
import { getLabelEntry } from '@/lib/labels';
import { humanizeInternalKey } from '@/lib/formatters';

interface ExplainPopupProps {
  data: ExplainResponse;
  onClose: () => void;
  theme?: 'dark' | 'light';
}

export default function ExplainPopup({ data, onClose }: ExplainPopupProps) {
  const obsTimestamp = data.telemetry?.provenance?.dataTimestamp || data.predictionTime;
  const formattedTime = obsTimestamp
    ? new Date(obsTimestamp).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : 'N/A';

  const snapUncertain = data.snapDistanceM > 120;

  return (
    <div
      role="region"
      aria-label={`Location inspection for ${data.targetName}`}
      className="w-full rounded-xl border border-[#DCE4E9] bg-white p-4 text-[#172B3A] shadow-lg space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge tone={evidenceToBadgeTone(data.evidenceStatus)} />
            <StatusBadge
              tone={telemetryToBadgeTone(data.dataFreshness)}
              label={`${data.dataFreshness.toUpperCase()} • ${formattedTime} IST`}
            />
            {data.isSimulatedCorrelation && (
              <StatusBadge tone="simulated" label={getLabelEntry('SIMULATED_SCENARIO_CORRELATION').label} />
            )}
          </div>
          <h3 className="text-base font-semibold text-[#102A43] leading-snug pt-0.5">
            {data.targetName}
          </h3>
          <div className="text-xs text-[#627586] flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span>Ward {data.ward}</span>
            <span>•</span>
            <span>{getLabelEntry(data.structureClass).label}</span>
            <span>•</span>
            <span>Snap {data.snapDistanceM.toFixed(0)}m</span>
            <span>•</span>
            <span>{data.modelVersion}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close segment explanation"
          className="p-1.5 rounded-lg text-[#627586] hover:bg-[#F3F6F8] hover:text-[#102A43]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {snapUncertain && (
        <div className="rounded-lg border border-[#D69A35]/40 bg-[#FDF5E6] px-3 py-2 text-xs text-[#85580A] flex items-start gap-2">
          <MapPin className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Nearest mapped arterial corridor is {data.snapDistanceM.toFixed(0)}m from your tap point.
            Overlapping flyover vs. ground lanes or unmapped side streets cannot be disambiguated automatically here.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <RiskIndicator
          score={data.riskScore}
          category={data.riskCategory}
          severity={data.severity}
        />
        <span className="text-xs text-[#627586]">
          Heuristic index only — not probability or measured water depth
        </span>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-lg border border-[#DCE4E9] bg-[#F3F6F8] p-2.5">
          <div className="text-[#627586] flex items-center gap-1 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 text-[#176B70]" />
            Data Quality
          </div>
          <div className="mt-1 font-mono font-bold uppercase text-[#102A43]">
            {data.dataQualityLevel}
          </div>
        </div>
        <div className="rounded-lg border border-[#DCE4E9] bg-[#F3F6F8] p-2.5">
          <div className="text-[#627586] font-medium">HAND Proxy</div>
          <div className="mt-1 font-mono font-bold tabular-nums text-[#102A43]">
            {data.handProxyM.toFixed(1)} m
          </div>
        </div>
        <div className="rounded-lg border border-[#DCE4E9] bg-[#F3F6F8] p-2.5">
          <div className="text-[#627586] font-medium">SWD Capacity</div>
          <div className="mt-1 font-semibold text-[#102A43]">
            {data.drainageCapacityKnown ? 'Known' : 'Unknown'}
          </div>
        </div>
      </div>

      {/* Factor Breakdown */}
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-[#627586] flex items-center gap-1.5">
          <Waves className="w-3.5 h-3.5 text-[#176B70]" />
          <span>Model Contributing Factors (Horizon {data.forecastHorizon})</span>
        </div>
        <div className="space-y-2">
          {data.factors.map((f) => (
            <div key={f.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#172B3A]">{f.label}</span>
                <span className="font-mono font-semibold tabular-nums text-[#176B70]">
                  {f.value}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#DCE4E9] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#176B70]"
                  style={{ width: `${Math.min(100, Math.max(6, f.impactPct))}%` }}
                />
              </div>
              <p className="text-[11px] text-[#627586] leading-snug">{f.description}</p>
            </div>
          ))}
        </div>
      </div>

      {data.missingInputs.length > 0 && (
        <div className="rounded-lg border border-[#DCE4E9] bg-[#F8FAFB] p-2.5 text-xs text-[#627586]">
          <div className="font-semibold text-[#102A43] flex items-center gap-1 mb-1">
            <AlertCircle className="w-3.5 h-3.5 text-[#7C8995]" />
            <span>Missing or Proxy Inputs</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.missingInputs.map((m) => (
              <span
                key={m}
                className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] px-2 py-0.5 text-[11px] text-[var(--fg-ink)]"
              >
                {getLabelEntry(m).label === m ? humanizeInternalKey(m) : getLabelEntry(m).label}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-[#DCE4E9] pt-2.5 flex items-start gap-2 text-xs text-[#627586]">
        <Info className="w-4 h-4 shrink-0 text-[#176B70] mt-0.5" />
        <p className="leading-relaxed">{data.summaryText}</p>
      </div>
    </div>
  );
}
