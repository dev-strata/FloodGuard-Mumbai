import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-6 text-center space-y-4">
        <div className="mx-auto h-11 w-11 rounded-md bg-[var(--fg-subtle)] text-[var(--fg-teal)] flex items-center justify-center">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="font-heading text-xl font-bold text-[var(--fg-ink)]">Page not found (404)</h1>
          <p className="text-xs text-[var(--fg-secondary)]">
            The requested FloodGuard Mumbai route does not exist.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link
            href="/"
            className="min-h-[44px] px-4 py-2 rounded-md bg-[var(--fg-teal)] text-white text-xs font-semibold inline-flex items-center"
          >
            Back to Home
          </Link>
          <Link
            href="/citizen"
            className="min-h-[44px] px-4 py-2 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center"
          >
            Citizen Portal
          </Link>
        </div>
      </div>
    </div>
  );
}
