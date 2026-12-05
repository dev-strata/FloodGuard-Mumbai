'use client';

import React from 'react';
import { Clock, Droplets, Info, Waves } from 'lucide-react';
import { FLOOD_GATE_THRESHOLD_TIDE_M } from '@shared/constants';
import type { HourlyForecastSlot, TelemetryCondition } from '@shared/types';
import { Disclosure, ProvenanceBadge } from '@/components/ui/Primitives';

interface TideLockAdvisorProps {
  telemetry: TelemetryCondition | null;
  offlineMode?: boolean;
}

export function isTideLockOverlapSlot(slot: HourlyForecastSlot): boolean {
  if (!slot.rainAvailable || !slot.tideAvailable) return false;
  if (slot.tideHeightM === null || slot.tideHeightM === undefined) return false;
  return slot.tideHeightM >= FLOOD_GATE_THRESHOLD_TIDE_M;
}

export function TideLockAdvisor({ telemetry, offlineMode = false }: TideLockAdvisorProps) {
  const slots = telemetry?.hourlyForecast6h ?? [];
  const status = telemetry?.provenance?.status ?? 'unavailable';
  const hasAnyHourly = slots.some((s) => s.rainAvailable || s.tideAvailable);
  const overlapSlots = slots.filter(isTideLockOverlapSlot);

  return (
    <section
      aria-label="Mumbai Tide and Commute Window"
      className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[var(--fg-teal)]" />
            <h3 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Mumbai Tide and Commute Window
            </h3>
          </div>
          <p className="text-xs text-[var(--fg-secondary)]">
            Next 6 hours: modelled rainfall and sea-level context (model context threshold {FLOOD_GATE_THRESHOLD_TIDE_M} m).
          </p>
        </div>
        <ProvenanceBadge status={status} offlineMode={offlineMode} />
      </div>

      {!hasAnyHourly ? (
        <div className="rounded-md bg-[var(--fg-subtle)] p-3.5 text-xs text-[var(--fg-secondary)] flex items-start gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Hourly rainfall and sea-level forecast series are currently unavailable from the upstream feed.
          </span>
        </div>
      ) : (
        <>
          <div className="flex flex-nowrap gap-2.5 overflow-x-auto no-scrollbar snap-x pb-1 sm:grid sm:grid-cols-6 sm:gap-2 sm:overflow-visible sm:pb-0">
            {slots.map((slot) => {
              const elevated = isTideLockOverlapSlot(slot);
              return (
                <div
                  key={slot.label}
                  className={`min-w-[112px] shrink-0 snap-start sm:min-w-0 sm:shrink rounded-md p-2.5 text-xs space-y-1.5 ${
                    elevated
                      ? 'bg-[var(--fg-amber-tint)] text-[var(--fg-amber-ink)]'
                      : 'bg-[var(--fg-subtle)] text-[var(--fg-ink)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-bold">{slot.label}</span>
                    {elevated && (
                      <span className="text-[10px] font-semibold uppercase">Overlap</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 font-mono tabular-nums text-[11px]">
                    <Droplets className="w-3 h-3 text-[var(--fg-teal)] shrink-0" />
                    <span>
                      {slot.rainAvailable && slot.rainMm !== null ? `${slot.rainMm} mm/h` : 'Unavailable'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] text-[var(--fg-secondary)]">
                    <Waves className="w-3 h-3 text-[var(--fg-teal)] shrink-0" />
                    <span>
                      {slot.tideAvailable && slot.tideHeightM !== null ? `${slot.tideHeightM} m` : 'Sea level unavailable'}
                    </span>
                  </div>

                  <div className="text-[10px] font-medium leading-tight">
                    {elevated
                      ? 'Elevated rainfall and sea level overlap'
                      : slot.rainAvailable && slot.tideAvailable
                        ? 'Below model context threshold'
                        : 'Partial or unavailable'}
                  </div>
                </div>
              );
            })}
          </div>

          {overlapSlots.length > 0 && (
            <div className="rounded-md bg-[var(--fg-amber-tint)] px-3.5 py-2.5 text-xs text-[var(--fg-amber-ink)]">
              Potential rainfall and elevated sea-level overlap detected. Consider delaying non-essential travel and checking current local conditions.
            </div>
          )}
        </>
      )}

      <Disclosure title="Sea-level source note">
        {telemetry?.marine?.tideContextNote ||
          'Provisional coastal sea-level proxy (MSL context offset), not an official Colaba or Apollo Bunder tide-gauge reading.'}
      </Disclosure>

      <p className="text-[11px] text-[var(--fg-secondary)]">
        Contextual decision support, not a hydrodynamic prediction. Check current local conditions.
      </p>
    </section>
  );
}
