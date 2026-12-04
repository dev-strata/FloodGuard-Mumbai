'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, HelpCircle, ShieldAlert, ShieldCheck } from 'lucide-react';
import { RISK_BANDS } from '@/styles/tokens';

export interface RiskGaugeProps {
  score: number | null | undefined;
  category?: 'low' | 'moderate' | 'high' | string;
  label?: string;
  unavailableReason?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function resolveRiskBand(score: number | null | undefined) {
  if (score === null || score === undefined || Number.isNaN(score)) {
    return {
      key: 'unavailable' as const,
      text: 'Unavailable',
      strokeVar: 'var(--fg-unknown)',
      badgeClass: 'bg-[var(--fg-subtle)] text-[var(--fg-secondary)] border-[var(--fg-border)]',
      clamped: null as number | null,
    };
  }
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= RISK_BANDS.high.min) {
    return {
      key: 'high' as const,
      text: RISK_BANDS.high.label,
      strokeVar: 'var(--fg-crimson)',
      badgeClass: 'bg-[var(--fg-crimson-tint)] text-[var(--fg-crimson-ink)] border-[var(--fg-crimson)]/35',
      clamped,
    };
  }
  if (clamped >= RISK_BANDS.moderate.min) {
    return {
      key: 'moderate' as const,
      text: RISK_BANDS.moderate.label,
      strokeVar: 'var(--fg-amber)',
      badgeClass: 'bg-[var(--fg-amber-tint)] text-[var(--fg-amber-ink)] border-[var(--fg-amber)]/35',
      clamped,
    };
  }
  return {
    key: 'low' as const,
    text: RISK_BANDS.low.label,
    strokeVar: 'var(--fg-safe)',
    badgeClass: 'bg-[var(--fg-safe-tint)] text-[var(--fg-safe-ink)] border-[var(--fg-safe)]/35',
    clamped,
  };
}

function BandIcon({ bandKey }: { bandKey: 'low' | 'moderate' | 'high' | 'unavailable' }) {
  if (bandKey === 'high') return <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  if (bandKey === 'moderate') return <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  if (bandKey === 'low') return <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  return <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

export function RiskGauge({
  score,
  label = 'Modelled Risk',
  unavailableReason = 'Modelled risk score is currently unavailable.',
  size = 'md',
  className = '',
}: RiskGaugeProps) {
  const prefersReducedMotion = useReducedMotion();
  const band = resolveRiskBand(score);
  const hasScore = band.clamped !== null;

  const radius = 76;
  const circumference = Math.PI * radius;
  const progressLength = hasScore ? (band.clamped! / 100) * circumference : 0;
  const dashOffset = circumference - progressLength;
  const svgWidth = size === 'sm' ? 168 : 204;
  const svgHeight = size === 'sm' ? 96 : 114;

  return (
    <div className={`flex flex-col items-start gap-2 ${className}`}>
      <div className="flex items-center justify-between w-full gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-secondary)]">
          {label}
        </span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${band.badgeClass}`}
        >
          <BandIcon bandKey={band.key} />
          <span>{band.text}</span>
        </span>
      </div>

      <div className="relative flex flex-col items-center self-center sm:self-start">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox="0 0 200 112"
          role="img"
          aria-label={
            hasScore
              ? `${label}: ${band.clamped} out of 100, ${band.text}`
              : `${label}: Unavailable. ${unavailableReason}`
          }
          className="overflow-visible"
        >
          <path
            d="M 24 96 A 76 76 0 0 1 176 96"
            fill="none"
            stroke="var(--fg-border)"
            strokeWidth="14"
            strokeLinecap="round"
          />

          {hasScore && (
            <motion.path
              d="M 24 96 A 76 76 0 0 1 176 96"
              fill="none"
              stroke={band.strokeVar}
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={prefersReducedMotion ? { strokeDashoffset: dashOffset } : { strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: dashOffset }}
              transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.6, ease: 'easeOut' }}
            />
          )}

          <text x="20" y="110" fontSize="10" fill="var(--fg-secondary)" className="font-mono" textAnchor="middle">
            0
          </text>
          <text x="100" y="14" fontSize="10" fill="var(--fg-secondary)" className="font-mono" textAnchor="middle">
            50
          </text>
          <text x="180" y="110" fontSize="10" fill="var(--fg-secondary)" className="font-mono" textAnchor="middle">
            100
          </text>
        </svg>

        <div className="-mt-4 flex items-baseline gap-1 font-mono tabular-nums">
          <span className="text-3xl font-bold text-[var(--fg-ink)]">
            {hasScore ? band.clamped : 'Unavailable'}
          </span>
          {hasScore && <span className="text-xs text-[var(--fg-secondary)]">/ 100</span>}
        </div>
      </div>

      {!hasScore && (
        <p className="text-xs text-[var(--fg-secondary)] leading-snug">{unavailableReason}</p>
      )}

      <p className="text-[11px] leading-snug text-[var(--fg-secondary)]">
        Heuristic score, NOT flood probability or measured depth.
      </p>
    </div>
  );
}
