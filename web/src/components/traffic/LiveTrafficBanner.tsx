'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Car, RefreshCw } from 'lucide-react';
import type { TrafficIncidentItem, TrafficIncidentsResponse } from '@shared/types';
import { getTrafficIncidents } from '@/lib/api';
import { StatusBadge } from '@/components/ui/Primitives';

interface LiveTrafficBannerProps {
  rainfallMmHr?: number;
  isSimulatedRain?: boolean;
  onIncidentsChange?: (incidents: TrafficIncidentItem[]) => void;
}

export function LiveTrafficBanner({
  rainfallMmHr,
  isSimulatedRain = false,
  onIncidentsChange,
}: LiveTrafficBannerProps) {
  const [enabled, setEnabled] = useState(Boolean(isSimulatedRain));
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<TrafficIncidentsResponse | null>(null);

  useEffect(() => {
    if (isSimulatedRain) {
      setEnabled(true);
    }
  }, [isSimulatedRain]);

  const loadTraffic = async () => {
    setLoading(true);
    try {
      const res = await getTrafficIncidents(rainfallMmHr);
      setData(res);
      onIncidentsChange?.(res.incidents || []);
    } catch {
      setData({
        status: 'unavailable',
        reason: 'Unable to reach traffic endpoint.',
        provenance: 'TomTom Live Traffic - Indirect Disruption Signal, Not a Physical Water Gauge',
        rainfallMmHr: rainfallMmHr ?? 0,
        incidents: [],
      });
      onIncidentsChange?.([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (enabled) {
      void loadTraffic();
    } else {
      onIncidentsChange?.([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, rainfallMmHr]);

  const corroborated = (data?.incidents || []).filter(
    (i) => i.crossCheckTag === 'traffic_corroborated_disruption'
  );

  const groupedCorridors = Object.values(
    corroborated.reduce<Record<string, { name: string; count: number; categories: Set<string> }>>(
      (acc, item) => {
        const key = item.nearestCorridor || 'Unknown Corridor';
        if (!acc[key]) {
          acc[key] = { name: key, count: 0, categories: new Set() };
        }
        acc[key].count += 1;
        acc[key].categories.add(item.categoryLabel);
        return acc;
      },
      {}
    )
  );

  return (
    <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Car className="w-4 h-4 text-[var(--fg-teal)]" />
          <span className="text-xs font-semibold text-[var(--fg-ink)]">
            Live Traffic + Flood-Zone Cross-Check
          </span>
          {data?.status === 'live' && (
            <StatusBadge tone="live" label={`LIVE (${data.incidents.length})`} />
          )}
          {data?.status === 'unavailable' && enabled && (
            <StatusBadge tone="unavailable" label="UNAVAILABLE" />
          )}
        </div>
        <div className="flex items-center gap-2">
          {enabled && (
            <button
              type="button"
              onClick={() => void loadTraffic()}
              disabled={loading}
              className="min-h-[36px] px-2.5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-xs font-semibold text-[var(--fg-ink)] inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setEnabled((v) => !v)}
            className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors ${
              enabled
                ? 'bg-[var(--fg-teal)] text-white'
                : 'border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)]'
            }`}
          >
            {enabled ? 'Live Traffic: On' : 'Show Live Traffic'}
          </button>
        </div>
      </div>

      {enabled && (
        <div className="space-y-2 text-xs text-[var(--fg-secondary)]">
          <div>
            Provenance: TomTom Live Traffic - Indirect Disruption Signal, Not a Physical Water Gauge
          </div>

          {data?.status === 'unavailable' && data.reason && (
            <div className="rounded-md bg-[var(--fg-subtle)] p-2 text-[var(--fg-secondary)]">
              {data.reason}
            </div>
          )}

          {corroborated.length > 0 && (
            <div className="rounded-md bg-[var(--fg-amber-tint)] p-2.5 text-[var(--fg-amber-ink)] space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {corroborated.length} traffic disruption{corroborated.length > 1 ? 's' : ''} near flood-sensitive corridors
                </span>
                {isSimulatedRain && (
                  <StatusBadge tone="simulated" label="SIMULATED RAIN + LIVE TRAFFIC" />
                )}
              </div>
              <div className="text-[11px]">
                Route warning:{' '}
                {groupedCorridors
                  .map(
                    (g) =>
                      `${g.name} (${g.count} ${g.count === 1 ? 'incident' : 'incidents'}: ${Array.from(g.categories).join(', ')})`
                  )
                  .join('; ')}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
