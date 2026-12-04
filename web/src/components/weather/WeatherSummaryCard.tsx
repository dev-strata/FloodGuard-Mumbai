'use client';

import React from 'react';
import { CloudRain, Clock, MapPin, Waves } from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';
import { StatusBadge } from '@/components/ui/Primitives';
import { formatRelativeIstTime } from '@/lib/citizenStorage';
import { formatWeatherAvailability, getWeatherBadgeMeta } from '@/lib/weatherViewModel';

interface WeatherSummaryCardProps {
  telemetry: TelemetryCondition | null;
  offlineMode?: boolean;
  compact?: boolean;
  showTide?: boolean;
  className?: string;
}

export default function WeatherSummaryCard({
  telemetry,
  offlineMode = false,
  compact = false,
  showTide = true,
  className = '',
}: WeatherSummaryCardProps) {
  const status = telemetry?.provenance?.status ?? 'unavailable';
  const { tone, label: badgeLabel } = getWeatherBadgeMeta(telemetry, offlineMode);
  const { rainAvailable, marineAvailable, rainText, forecastText, tideText } =
    formatWeatherAvailability(telemetry);

  const fetchedAt = telemetry?.provenance?.fetchedAt || telemetry?.updatedAt || null;
  const ageMin = telemetry?.provenance?.ageMinutes;
  const measurementLabel =
    telemetry?.provenance?.isSimulated || offlineMode
      ? 'Simulated / demo scenario'
      : status === 'unavailable'
      ? 'No live or cached model feed'
      : 'Gridded NWP model estimate (not IMD rain/tide gauge)';

  if (compact) {
    return (
      <div
        className={`rounded-xl border border-[#DCE4E9] bg-white px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2.5 ${className}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={tone} label={badgeLabel} />
          <span className="font-semibold text-[#102A43] inline-flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-[#176B70]" />
            Mumbai city reference weather estimate
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[#172B3A]">
          <span className="inline-flex items-center gap-1">
            <CloudRain className="w-3.5 h-3.5 text-[#176B70]" />
            {rainAvailable ? `${rainText} (${forecastText})` : 'Rainfall unavailable'}
          </span>
          {showTide && (
            <span className="inline-flex items-center gap-1">
              <Waves className="w-3.5 h-3.5 text-[#627586]" />
              {marineAvailable ? `${tideText} (prov. MSL offset)` : 'Tide unavailable'}
            </span>
          )}
          <span className="text-[11px] text-[#627586] inline-flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {fetchedAt ? formatRelativeIstTime(fetchedAt) : 'No timestamp'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Mumbai city reference weather summary"
      className={`rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#176B70]">
              Mumbai City Reference Weather Estimate
            </span>
            <StatusBadge tone={tone} label={badgeLabel} />
          </div>
          <p className="text-xs text-[#627586] mt-1">{measurementLabel}</p>
        </div>
        <div className="text-right font-mono text-[11px] text-[#627586] tabular-nums">
          <div>
            {fetchedAt
              ? `Updated ${formatRelativeIstTime(fetchedAt)}${
                  ageMin !== null && ageMin !== undefined ? ` (${ageMin}m old)` : ''
                }`
              : 'Not yet retrieved'}
          </div>
          <div>Source: {telemetry?.source || 'unavailable'}</div>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${showTide ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
        <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
          <div className="text-xs text-[#627586] flex items-center justify-between">
            <span>Current / Past 1h Rainfall</span>
            <CloudRain className="w-3.5 h-3.5 text-[#176B70]" />
          </div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A43]">
            {rainText}
          </div>
          <div className="text-[11px] text-[#627586] mt-0.5 font-mono tabular-nums">
            {rainAvailable && telemetry?.rainfall6hMm !== null && telemetry?.rainfall6hMm !== undefined
              ? `Past 6h total: ${telemetry.rainfall6hMm.toFixed(1)} mm`
              : telemetry?.weather?.error || 'Weather feed unavailable — no synthetic substitution'}
          </div>
        </div>

        <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
          <div className="text-xs text-[#627586]">Next 6h Model Forecast</div>
          <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A43]">
            {forecastText}
          </div>
          <div className="text-[11px] text-[#627586] mt-0.5">
            {rainAvailable
              ? `Weather: ${(telemetry?.provenance?.weatherStatus || status).toUpperCase()} • ${
                  telemetry?.provenance?.weatherDataTimestamp
                    ? formatRelativeIstTime(telemetry.provenance.weatherDataTimestamp)
                    : telemetry?.provenance?.weatherFetchedAt
                    ? formatRelativeIstTime(telemetry.provenance.weatherFetchedAt)
                    : 'Model NWP'
                }`
              : 'Awaiting live/cached weather provider recovery'}
          </div>
        </div>

        {showTide && (
          <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <div className="text-xs text-[#627586] flex items-center justify-between">
              <span>Coastal Sea-Level Context</span>
              <Waves className="w-3.5 h-3.5 text-[#627586]" />
            </div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A43]">
              {tideText}
            </div>
            <div className="text-[11px] text-[#627586] mt-0.5">
              {marineAvailable
                ? `Marine: ${(telemetry?.provenance?.marineStatus || status).toUpperCase()} • Prov. +2.55m MSL (${
                    telemetry?.seaLevelMslM !== null && telemetry?.seaLevelMslM !== undefined
                      ? `${telemetry.seaLevelMslM.toFixed(2)}m`
                      : '—'
                  }) • ${telemetry?.tideTrend || 'low'}`
                : telemetry?.marine?.error || 'Marine feed unavailable'}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
