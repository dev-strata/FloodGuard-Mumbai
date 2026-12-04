'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { AnimatedButton } from '@/components/ui/Button';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-6 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-md bg-[var(--fg-crimson-tint)] text-[var(--fg-crimson-ink)] flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="font-heading text-xl font-bold text-[var(--fg-ink)]">Something went wrong</h1>
          <p className="text-xs text-[var(--fg-secondary)]">
            An unexpected error occurred while rendering this view.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <AnimatedButton variant="primary" size="md" onClick={reset}>
            Try again
          </AnimatedButton>
          <Link
            href="/"
            className="min-h-[44px] px-4 py-2 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
