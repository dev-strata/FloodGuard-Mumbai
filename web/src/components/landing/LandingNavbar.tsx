'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Menu, Waves, X } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/MotionPrimitives';

export function LandingNavbar() {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--fg-border)] bg-[var(--fg-surface)]">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 min-h-[64px] flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="h-9 w-9 rounded-md bg-[var(--fg-navy)] text-white flex items-center justify-center shrink-0">
            <Waves className="w-5 h-5" />
          </span>
          <div>
            <div className="text-sm font-bold text-[var(--fg-ink)]">FloodGuard Mumbai</div>
            <div className="text-[11px] text-[var(--fg-secondary)]">Urban Flood Screening</div>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-3">
          <Link href="/citizen" className="min-h-[44px] px-3 inline-flex items-center text-xs font-semibold text-[var(--fg-ink)] hover:text-[var(--fg-teal)]">
            Citizen Portal
          </Link>
          <Link href="/dispatch" className="min-h-[44px] px-3 inline-flex items-center text-xs font-semibold text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]">
            Emergency Ops
          </Link>
          <Link href="/admin" className="min-h-[44px] px-3 inline-flex items-center text-xs font-semibold text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]">
            Civic Admin
          </Link>
          <Link href="/auth" className="min-h-[44px] px-3.5 rounded-md bg-[var(--fg-teal)] text-white inline-flex items-center text-xs font-semibold hover:bg-[var(--fg-teal-hover)] transition-colors">
            Sign In
          </Link>
          <ThemeToggle />
        </nav>

        <div className="flex md:hidden items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] text-[var(--fg-ink)]"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[var(--fg-border)] bg-[var(--fg-surface)] px-4 py-3 space-y-1"
        >
          <Link
            href="/citizen"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-sm font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]"
          >
            Citizen Portal
          </Link>
          <Link
            href="/dispatch"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-sm font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]"
          >
            Emergency Ops
          </Link>
          <Link
            href="/admin"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-sm font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]"
          >
            Civic Admin
          </Link>
          <Link
            href="/auth"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-sm font-semibold text-[var(--fg-teal)] hover:bg-[var(--fg-subtle)]"
          >
            Sign In
          </Link>
          <Link
            href="/privacy"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-xs text-[var(--fg-secondary)] hover:bg-[var(--fg-subtle)]"
          >
            Privacy
          </Link>
          <Link
            href="/terms"
            onClick={() => setMenuOpen(false)}
            className="min-h-[44px] px-3 rounded-md flex items-center text-xs text-[var(--fg-secondary)] hover:bg-[var(--fg-subtle)]"
          >
            Terms
          </Link>
        </nav>
      )}
    </header>
  );
}
