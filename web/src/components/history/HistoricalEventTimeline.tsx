'use client';

import React from 'react';
import { Calendar } from 'lucide-react';
import type { HistoryEventItem } from '@/lib/api';
import { Disclosure, EmptyState, StatusBadge } from '@/components/ui/Primitives';

interface HistoricalEventTimelineProps {
  events: HistoryEventItem[];
  dailyRainfallByDate?: Map<string, number>;
  attribution?: string;
  limitations?: string;
  emptyMessage?: string;
}

export function HistoricalEventTimeline({
  events,
  dailyRainfallByDate,
  attribution,
  limitations,
  emptyMessage = 'No archived flood reference for this year in the project.',
}: HistoricalEventTimelineProps) {
  if (events.length === 0) {
    return (
      <EmptyState
        icon={<Calendar className="w-5 h-5" />}
        title={emptyMessage}
        description="Historical reference entries are unverified contextual records, not confirmed flood footprints."
      />
    );
  }

  return (
    <div className="space-y-4">
      <ol className="relative border-l-2 border-[var(--fg-border)] pl-5 space-y-4">
        {events.map((ev) => {
          const modelledTotal = dailyRainfallByDate?.get(ev.eventDate);
          return (
            <li key={ev.id} className="relative space-y-2">
              <span
                aria-hidden="true"
                className="absolute -left-[25px] top-1.5 h-3 w-3 rounded-md border-2 border-[var(--fg-surface)] bg-[var(--fg-amber)]"
              />
              <div className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[var(--fg-ink)]">
                    {ev.eventDate} • Ward {ev.ward}
                  </span>
                  <StatusBadge tone="warning" label="Historical archive" />
                </div>

                <h3 className="text-sm font-bold text-[var(--fg-ink)]">{ev.title}</h3>
                <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">{ev.summary}</p>

                {modelledTotal !== undefined && (
                  <p className="text-xs font-mono text-[var(--fg-ink)] bg-[var(--fg-subtle)] rounded-md px-2.5 py-1.5">
                    Modelled daily total on that date: {modelledTotal} mm (reanalysis model, not a station gauge)
                  </p>
                )}

                {(ev.source || attribution || limitations) && (
                  <Disclosure title="Attribution and limitations">
                    <div className="space-y-1 text-xs text-[var(--fg-secondary)]">
                      {ev.source && <div>Source: {ev.source}</div>}
                      {attribution && <div>{attribution}</div>}
                      {limitations && <div>{limitations}</div>}
                    </div>
                  </Disclosure>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
