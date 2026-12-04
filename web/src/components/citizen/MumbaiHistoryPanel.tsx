'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, BarChart3 } from 'lucide-react';
import {
  fetchMumbaiHistoryEvents,
  fetchMumbaiHistoryRainfall,
  type HistoryEventsResponse,
  type HistoryRainfallResponse,
} from '@/lib/api';
import { AnimatedButton } from '@/components/ui/Button';
import { SegmentedTabs } from '@/components/ui/MotionPrimitives';
import { LoadingSkeleton, ProvenanceBadge } from '@/components/ui/Primitives';
import { HistoricalEventTimeline } from '@/components/history/HistoricalEventTimeline';

const YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function MumbaiHistoryPanel({ onBackToLive }: { onBackToLive: () => void }) {
  const prefersReducedMotion = useReducedMotion();
  const [year, setYear] = useState<number>(2024);
  const [wardFilter, setWardFilter] = useState<string>('all');
  const [eventsData, setEventsData] = useState<HistoryEventsResponse | null>(null);
  const [rainfallData, setRainfallData] = useState<HistoryRainfallResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      fetchMumbaiHistoryEvents(year).catch(() => null),
      fetchMumbaiHistoryRainfall(year).catch(() => null),
    ])
      .then(([evRes, rainRes]) => {
        if (!active) return;
        setEventsData(evRes);
        setRainfallData(rainRes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [year]);

  const dailyByDate = useMemo(() => {
    const map = new Map<string, number>();
    if (rainfallData?.daily?.time && rainfallData.daily.precipitationSum) {
      rainfallData.daily.time.forEach((d, idx) => {
        const v = rainfallData.daily?.precipitationSum?.[idx];
        if (v !== null && v !== undefined) map.set(d, v);
      });
    }
    return map;
  }, [rainfallData]);

  const filteredEvents = useMemo(() => {
    const list = eventsData?.events ?? [];
    if (wardFilter === 'all') return list;
    return list.filter((e) => e.ward === wardFilter);
  }, [eventsData, wardFilter]);

  const yearsWithEvents = useMemo(
    () => new Set(eventsData?.yearsWithEvents ?? [2019, 2020, 2021, 2023, 2024]),
    [eventsData]
  );

  const maxMonthly = Math.max(1, ...(rainfallData?.monthlyTotals ?? [1]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          ariaLabel="Select historical year"
          layoutId="history-year-tabs"
          value={String(year)}
          onChange={(v) => {
            setYear(Number(v));
            setWardFilter('all');
          }}
          items={YEARS.map((y) => ({
            id: String(y),
            label: yearsWithEvents.has(y) ? `${y} *` : String(y),
          }))}
        />

        <AnimatedButton
          size="sm"
          variant="secondary"
          leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
          onClick={onBackToLive}
        >
          Back to live view
        </AnimatedButton>
      </div>

      {loading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <motion.div
          key={year}
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
          className="space-y-5"
        >
          {/* Monthly Rainfall Bar Chart */}
          <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[var(--fg-teal)]" />
                <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                  Mumbai Monthly Reanalysis Rainfall ({year})
                </h2>
              </div>
              <ProvenanceBadge status={rainfallData?.freshness ?? 'unavailable'} />
            </div>

            {rainfallData?.monthlyTotals && rainfallData.monthlyTotals.length === 12 ? (
              <div className="grid grid-cols-12 gap-1.5 items-end h-36 pt-4">
                {rainfallData.monthlyTotals.map((val, idx) => (
                  <div key={MONTHS[idx]} className="flex flex-col items-center gap-1 h-full justify-end">
                    <div
                      title={`${MONTHS[idx]}: ${val} mm`}
                      style={{ height: `${Math.max(4, Math.round((val / maxMonthly) * 100))}%` }}
                      className="w-full rounded-sm bg-[var(--fg-teal)]"
                    />
                    <span className="text-[10px] font-mono text-[var(--fg-secondary)]">{MONTHS[idx]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--fg-secondary)]">Historical rainfall series unavailable.</p>
            )}

            <p className="text-[11px] text-[var(--fg-secondary)]">
              HISTORICAL, reanalysis model data. Coarse resolution; extreme local rainfall can be under-represented. {rainfallData?.attribution || ''}
            </p>
          </section>

          {/* Top 5 Modelled Daily Totals */}
          {rainfallData?.top5Days && rainfallData.top5Days.length > 0 && (
            <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-2">
              <h3 className="font-heading text-sm font-bold text-[var(--fg-ink)]">
                Highest modelled daily totals ({year})
              </h3>
              <div className="divide-y divide-[var(--fg-border)] text-xs">
                {rainfallData.top5Days.map((d) => (
                  <div key={d.date} className="py-2 flex items-center justify-between">
                    <span className="font-mono text-[var(--fg-ink)]">{d.date}</span>
                    <span className="font-mono font-bold text-[var(--fg-ink)]">{d.precipitationMm} mm (modelled)</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Event Timeline */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                Mumbai Flood Memory Timeline ({year})
              </h2>
              {eventsData && eventsData.events.length > 0 && (
                <select
                  aria-label="Filter timeline by ward"
                  value={wardFilter}
                  onChange={(e) => setWardFilter(e.target.value)}
                  className="min-h-[36px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-2.5 text-xs text-[var(--fg-ink)]"
                >
                  <option value="all">All wards</option>
                  {Array.from(new Set(eventsData.events.map((e) => e.ward))).map((w) => (
                    <option key={w} value={w}>Ward {w}</option>
                  ))}
                </select>
              )}
            </div>

            <HistoricalEventTimeline
              events={filteredEvents}
              dailyRainfallByDate={dailyByDate}
              attribution={eventsData?.attribution}
              limitations={eventsData?.limitations}
            />
          </section>
        </motion.div>
      )}
    </div>
  );
}
