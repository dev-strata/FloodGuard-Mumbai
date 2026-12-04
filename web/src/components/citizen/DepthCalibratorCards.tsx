'use client';

import React from 'react';
import { HelpCircle } from 'lucide-react';

export interface DepthChoice {
  id: 'ankle' | 'tyre' | 'waist' | 'unknown';
  title: string;
  reference: string;
  depthCm: number | null;
}

export const VISUAL_DEPTH_CHOICES: DepthChoice[] = [
  {
    id: 'ankle',
    title: 'Footpath curb',
    reference: 'About 15 cm',
    depthCm: 15,
  },
  {
    id: 'tyre',
    title: 'Auto-rickshaw tyre rim or car bumper',
    reference: 'About 25 to 30 cm',
    depthCm: 28,
  },
  {
    id: 'waist',
    title: 'BEST bus bottom step or waist',
    reference: 'About 50 cm or more',
    depthCm: 55,
  },
  {
    id: 'unknown',
    title: 'Unsure, skip',
    reference: 'Unknown depth (saved as unmeasured)',
    depthCm: null,
  },
];

function DepthIllustration({ id }: { id: DepthChoice['id'] }) {
  if (id === 'ankle') {
    return (
      <svg viewBox="0 0 80 48" className="w-16 h-10 shrink-0" aria-hidden="true">
        <rect x="0" y="34" width="80" height="14" fill="var(--fg-teal)" fillOpacity="0.2" rx="2" />
        <rect x="4" y="24" width="22" height="24" fill="var(--fg-secondary)" fillOpacity="0.35" rx="2" />
        <path d="M 46 10 L 46 38 L 56 38" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" />
        <line x1="0" y1="34" x2="80" y2="34" stroke="var(--fg-teal)" strokeWidth="2" />
      </svg>
    );
  }
  if (id === 'tyre') {
    return (
      <svg viewBox="0 0 80 48" className="w-16 h-10 shrink-0" aria-hidden="true">
        <rect x="0" y="26" width="80" height="22" fill="var(--fg-amber)" fillOpacity="0.2" rx="2" />
        <circle cx="24" cy="34" r="10" stroke="currentColor" strokeWidth="3" fill="none" />
        <circle cx="58" cy="34" r="10" stroke="currentColor" strokeWidth="3" fill="none" />
        <path d="M 14 28 L 22 14 L 54 14 L 66 28 Z" stroke="currentColor" strokeWidth="2.5" fill="none" />
        <line x1="0" y1="26" x2="80" y2="26" stroke="var(--fg-amber)" strokeWidth="2" />
      </svg>
    );
  }
  if (id === 'waist') {
    return (
      <svg viewBox="0 0 80 48" className="w-16 h-10 shrink-0" aria-hidden="true">
        <rect x="0" y="18" width="80" height="30" fill="var(--fg-crimson)" fillOpacity="0.18" rx="2" />
        <rect x="14" y="8" width="52" height="30" rx="4" stroke="currentColor" strokeWidth="2.5" fill="none" />
        <rect x="20" y="13" width="12" height="9" rx="1" fill="currentColor" fillOpacity="0.25" />
        <rect x="36" y="13" width="12" height="9" rx="1" fill="currentColor" fillOpacity="0.25" />
        <line x1="0" y1="18" x2="80" y2="18" stroke="var(--fg-crimson)" strokeWidth="2" />
      </svg>
    );
  }
  return (
    <div className="w-16 h-10 shrink-0 flex items-center justify-center rounded-md bg-[var(--fg-subtle)] text-[var(--fg-secondary)]">
      <HelpCircle className="w-6 h-6" aria-hidden="true" />
    </div>
  );
}

interface DepthCalibratorCardsProps {
  value: number | null;
  onChange: (depthCm: number | null) => void;
}

export function DepthCalibratorCards({ value, onChange }: DepthCalibratorCardsProps) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {VISUAL_DEPTH_CHOICES.map((choice) => {
          const selected =
            choice.depthCm === null ? value === null : value === choice.depthCm;
          return (
            <button
              key={choice.id}
              type="button"
              onClick={() => onChange(choice.depthCm)}
              aria-pressed={selected}
              className={`min-h-[68px] flex items-center gap-3 rounded-md border p-3 text-left transition-colors ${
                selected
                  ? 'border-[var(--fg-teal)] bg-[var(--fg-teal-soft)] text-[var(--fg-ink)] ring-1 ring-[var(--fg-teal)]'
                  : 'border-[var(--fg-border)] bg-[var(--fg-surface)] text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]'
              }`}
            >
              <DepthIllustration id={choice.id} />
              <div className="min-w-0">
                <div className="text-xs font-bold leading-snug">{choice.title}</div>
                <div className="text-[11px] text-[var(--fg-secondary)] leading-snug mt-0.5">
                  {choice.reference}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-[var(--fg-secondary)]">
        Visual reference only, not a measurement. Selecting &ldquo;Unsure, skip&rdquo; records unknown depth (`depth_unknown = true`).
      </p>
    </div>
  );
}
