'use client';

import React, { useEffect, useState } from 'react';
import { Activity, Droplets, Waves } from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';
import { fetchBackendHealth, fetchPublicTelemetry } from '@/lib/api';
import { StatusBadge, telemetryToBadgeTone } from '@/components/ui/Primitives';

export function LandingTelemetryCard() {
  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [nodeCount, setNodeCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.allSettled([fetchPublicTelemetry(), fetchBackendHealth()])
      .then(([telRes, healthRes]) => {
        if (!active) return;
        if (telRes.status === 'fulfilled') setTelemetry(telRes.value);
        if (healthRes.status === 'fulfilled' && typeof healthRes.value?.nodes === 'number') {
          setNodeCount(healthRes.value.nodes);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const status = telemetry?.provenance?.status ?? 'unavailable';
  const rain = telemetry?.rainfallAvailable && telemetry.rainfallMmHr !== null
    ? `${telemetry.rainfallMmHr.toFixed(1)}`
    : '--';
  const tide = telemetry?.marineAvailable && telemetry.tideHeightM !== null
    ? `${telemetry.tideHeightM.toFixed(2)}`
    : '--';

  return (
    <div className="civic-card rounded-3xl p-6 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
            Mumbai Telemetry
          </div>
          <h2 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
            Monsoon &amp; Tide Snapshot
          </h2>
        </div>
        <StatusBadge
          tone={loading ? 'unknown' : telemetryToBadgeTone(status)}
          label={loading ? 'Checking…' : status === 'unavailable' ? 'Unavailable' : status.toUpperCase()}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-[var(--fg-subtle)]/70 p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Droplets className="w-3.5 h-3.5 text-[#0D9488]" />
            Rainfall Intensity
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[var(--fg-ink)]">
            {rain}{' '}
            <span className="text-xs font-normal text-[var(--fg-muted)]">
              {rain === '--' ? 'Unavailable' : 'mm/hr'}
            </span>
          </div>
        </div>
        <div className="rounded-2xl bg-[var(--fg-subtle)]/70 p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Waves className="w-3.5 h-3.5 text-[#0D9488]" />
            Arabian Sea Tide
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-[var(--fg-ink)]">
            {tide}{' '}
            <span className="text-xs font-normal text-[var(--fg-muted)]">
              {tide === '--' ? 'Unavailable' : 'm'}
            </span>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--fg-border)] p-3.5 flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-[var(--fg-muted)]">
          <Activity className="w-4 h-4 text-[#059669]" />
          <span>Arterial Graph Screened</span>
        </div>
        <span className="font-mono tabular-nums font-bold text-[var(--fg-ink)]">
          {nodeCount !== null ? `${nodeCount.toLocaleString('en-IN')} nodes` : 'Graph standby'}
        </span>
      </div>

      <p className="text-[11px] leading-snug text-[var(--fg-muted)]">
        Shared Open-Meteo city reference feed (same source as Citizen Home). Not an official IMD/BMC station gauge.
      </p>
    </div>
  );
}
