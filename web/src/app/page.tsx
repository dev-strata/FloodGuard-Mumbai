import Link from 'next/link';
import {
  Ambulance,
  ArrowRight,
  Building2,
  MapPin,
} from 'lucide-react';
import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { LandingTelemetryCard } from '@/components/landing/LandingTelemetryCard';

export default function LandingPage() {
  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex flex-col">
      <LandingNavbar />

      <main className="flex-1 mx-auto max-w-6xl w-full px-4 sm:px-6 py-10 space-y-12">
        {/* Hero + Live Telemetry */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] px-3 py-1 text-xs font-semibold text-[var(--fg-secondary)]">
              Research Prototype: Not an official BMC or 108 dispatch system
            </div>
            <h1 className="font-heading text-3xl sm:text-4xl font-bold tracking-tight text-[var(--fg-ink)]">
              Know before you go. Report what you see.
            </h1>
            <p className="text-sm sm:text-base text-[var(--fg-secondary)] leading-relaxed max-w-2xl">
              Ward-level flood risk screening for mapped Mumbai arterial roads, journey exposure comparison, anonymous waterlogging reports, and hospital approach screening.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                href="/citizen"
                className="min-h-[48px] px-5 rounded-md bg-[var(--fg-teal)] text-white text-sm font-semibold hover:bg-[var(--fg-teal-hover)] inline-flex items-center gap-2 transition-colors"
              >
                <span>Open Citizen Portal</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/auth?mode=signin"
                className="min-h-[48px] px-5 rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] text-sm font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] inline-flex items-center gap-2 transition-colors"
              >
                Sign In / Create Account
              </Link>
            </div>
          </div>

          <div id="telemetry" className="lg:col-span-5">
            <LandingTelemetryCard />
          </div>
        </section>

        {/* Workspace Showcase */}
        <section id="workspaces" className="space-y-5">
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--fg-teal)]">
              Role-Isolated Portals
            </div>
            <h2 className="font-heading text-2xl font-bold text-[var(--fg-ink)]">
              Select Your Operational Portal
            </h2>
            <p className="text-xs sm:text-sm text-[var(--fg-secondary)] max-w-2xl">
              Each role operates with an independent session, dedicated authentication flow, and specialized dashboard. Choose a panel below to sign in or register.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-citizen-tint)] text-[var(--fg-portal-citizen)] flex items-center justify-center">
                  <MapPin className="w-5 h-5" />
                </div>
                <h3 className="font-heading text-base font-bold text-[var(--fg-ink)]">Citizen Portal</h3>
                <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">
                  Arterial flood risk screening, journey exposure comparison, anonymous waterlogging reports, and Mumbai weather.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/auth?role=citizen&mode=signin"
                  className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-citizen)] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
                >
                  <span>Sign In</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                <Link
                  href="/auth?role=citizen&mode=register"
                  className="min-h-[44px] px-4 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center hover:bg-[var(--fg-border)]/40 transition-colors"
                >
                  Register
                </Link>
              </div>
            </div>

            <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-dispatch-tint)] text-[var(--fg-portal-dispatch)] flex items-center justify-center">
                  <Ambulance className="w-5 h-5" />
                </div>
                <h3 className="font-heading text-base font-bold text-[var(--fg-ink)]">Emergency Operations</h3>
                <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">
                  Graph-based hospital approach screening, incident review, and emergency corridor visibility.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/auth?role=dispatch&mode=signin"
                  className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-dispatch)] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
                >
                  <span>Sign In</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                <Link
                  href="/auth?role=dispatch&mode=register"
                  className="min-h-[44px] px-4 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center hover:bg-[var(--fg-border)]/40 transition-colors"
                >
                  Register
                </Link>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-md bg-[var(--fg-portal-admin-tint)] text-[var(--fg-portal-admin)] flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-heading text-base font-bold text-[var(--fg-ink)]">Civic Admin</h3>
                  <span className="rounded-md bg-[var(--fg-info-tint)] text-[var(--fg-info-ink)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
                    ADMINISTRATION
                  </span>
                </div>
                <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">
                  Report verification workflow, what-if rainfall scenario comparison, flood memory archive, and audit logs.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <Link
                href="/auth?role=admin&mode=signin"
                className="min-h-[44px] px-4 rounded-md bg-[var(--fg-portal-admin)] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
              >
                <span>Sign In</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/auth?role=admin&mode=register"
                className="min-h-[44px] px-4 rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center hover:bg-[var(--fg-border)]/40 transition-colors"
              >
                Register
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--fg-border)] bg-[var(--fg-surface)] py-6 px-4 sm:px-6">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--fg-secondary)]">
          <span>
            {currentYear} FloodGuard Mumbai. Research Prototype: Not an official BMC or 108 dispatch system.
          </span>
          <div className="flex items-center gap-4">
            <Link href="/citizen" className="hover:text-[var(--fg-ink)]">Citizen Portal</Link>
            <Link href="/privacy" className="hover:text-[var(--fg-ink)]">Privacy</Link>
            <Link href="/terms" className="hover:text-[var(--fg-ink)]">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
