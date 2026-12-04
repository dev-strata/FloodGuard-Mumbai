'use client';

import React from 'react';
import { LifeBuoy, Navigation, ShieldAlert, Users, Waves } from 'lucide-react';
import { AnimatedButton } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Primitives';

interface LocalPreviewGatewayProps {
  onEnterDemo: () => void;
}

const PREVIEW_ROWS = [
  { icon: <ShieldAlert className="w-4 h-4 text-[var(--fg-teal)] shrink-0" />, label: 'Risk screening' },
  { icon: <Navigation className="w-4 h-4 text-[var(--fg-teal)] shrink-0" />, label: 'Journey exposure planner' },
  { icon: <Users className="w-4 h-4 text-[var(--fg-teal)] shrink-0" />, label: 'Community flood watch' },
  { icon: <LifeBuoy className="w-4 h-4 text-[var(--fg-teal)] shrink-0" />, label: 'Emergency help' },
];

export function LocalPreviewGateway({ onEnterDemo }: LocalPreviewGatewayProps) {
  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-md bg-[var(--fg-navy)] text-white flex items-center justify-center shrink-0">
              <Waves className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-[var(--fg-ink)]">FloodGuard Mumbai</div>
              <div className="text-[11px] text-[var(--fg-secondary)]">Citizen Portal</div>
            </div>
          </div>
          <StatusBadge tone="info" label="LOCAL PREVIEW" />
        </div>

        <div className="space-y-1">
          <h1 className="font-heading text-xl font-bold text-[var(--fg-ink)]">
            Know before you go.
          </h1>
          <p className="text-xs text-[var(--fg-secondary)]">
            Mumbai Monsoon Intelligence &amp; Commuter Assistance.
          </p>
        </div>

        <ul className="space-y-2.5 border-y border-[var(--fg-border)] py-3.5">
          {PREVIEW_ROWS.map((row) => (
            <li key={row.label} className="flex items-center gap-2.5 text-sm text-[var(--fg-ink)]">
              {row.icon}
              <span>{row.label}</span>
            </li>
          ))}
        </ul>

        <AnimatedButton
          variant="primary"
          size="lg"
          trailingArrow
          onClick={onEnterDemo}
          className="w-full"
        >
          Explore Citizen Dashboard
        </AnimatedButton>

        <p className="text-xs text-[var(--fg-secondary)] leading-snug">
          Local preview only. Simulated data. Real submissions and database writes are disabled.
        </p>
      </div>
    </div>
  );
}
