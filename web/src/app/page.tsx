import Link from 'next/link';
import {
  Activity,
  Ambulance,
  ArrowRight,
  Building2,
  Droplets,
  Lock,
  MapPin,
  Navigation,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { ThemeToggle } from '@/components/ui/MotionPrimitives';

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] flex flex-col">
      {/* Sticky Glassmorphic Top Navbar */}
      <header className="sticky top-0 z-30 h-16 bg-[var(--fg-surface)]/85 backdrop-blur-md border-b border-[var(--fg-border)] px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#0C2D48] to-[#0D9488] text-white flex items-center justify-center shrink-0 shadow-sm">
            <Droplets className="w-4 h-4" />
          </div>
          <span className="font-heading font-bold text-base tracking-tight truncate">
            FloodGuard Mumbai
          </span>
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-xs font-semibold text-[var(--fg-muted)]">
          <a href="#telemetry" className="hover:text-[var(--fg-ink)] transition-colors">
            Live Map Preview
          </a>
          <a href="#workspaces" className="hover:text-[var(--fg-ink)] transition-colors">
            How It Works
          </a>
          <a href="#workspaces" className="hover:text-[var(--fg-ink)] transition-colors">
            Workspaces
          </a>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle />
          <Link
            href="/auth?mode=signin"
            className="min-h-[44px] px-3.5 rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)] text-xs font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] inline-flex items-center justify-center transition-colors"
          >
            Sign In
          </Link>
          <Link
            href="/auth?mode=signup"
            className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-700 text-xs font-semibold text-white shadow-sm hover:from-teal-700 hover:to-cyan-800 inline-flex items-center justify-center transition-all"
          >
            Sign Up
          </Link>
          <Link
            href="/dispatch"
            title="Operator Access"
            aria-label="Operator Access"
            className="hidden sm:inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[var(--fg-muted)] hover:text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] transition-colors"
          >
            <Lock className="w-4 h-4" />
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-10 py-10 md:py-16 space-y-16">
        {/* Hero Section */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full bg-[var(--fg-teal-soft)] px-3.5 py-1.5 text-xs font-semibold text-[#0D9488]">
              <span className="h-2 w-2 rounded-full bg-[#0D9488] animate-pulse" />
              Greater Mumbai · 1,183 Arterial Nodes
            </div>

            <h1 className="font-heading text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--fg-navy)] leading-[1.12]">
              Know before you step out. Navigate Mumbai&apos;s monsoon safely.
            </h1>

            <p className="text-base sm:text-lg text-[var(--fg-muted)] leading-relaxed max-w-2xl">
              Real-time ward risk screening, vehicle-clearance routing, and anonymous citizen
              waterlogging reports—built for daily commuters, emergency responders, and civic
              engineers.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/citizen"
                className="group min-h-[48px] px-6 rounded-2xl bg-gradient-to-r from-teal-600 to-cyan-700 text-white text-sm font-semibold shadow-[0_6px_18px_-6px_rgba(13,148,136,0.55)] hover:from-teal-700 hover:to-cyan-800 inline-flex items-center gap-2 transition-all"
              >
                Explore Citizen Map
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                href="/auth?mode=signin"
                className="min-h-[48px] px-5 rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] text-sm font-semibold text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] inline-flex items-center gap-2 transition-colors"
              >
                Sign In / Create Account
              </Link>
            </div>
          </div>

          {/* Compact Live Mumbai Weather & Tide Telemetry Card */}
          <div id="telemetry" className="lg:col-span-5">
            <div className="civic-card rounded-3xl p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--fg-muted)]">
                    Mumbai Telemetry
                  </div>
                  <h2 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
                    Monsoon &amp; Tide Snapshot
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-[#D97706]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" />
                  Live / Cached Feed
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[var(--fg-subtle)]/70 p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
                    <Droplets className="w-3.5 h-3.5 text-[#0D9488]" />
                    Rainfall Intensity
                  </div>
                  <div className="font-mono text-2xl font-bold text-[var(--fg-ink)]">
                    11 <span className="text-xs font-normal text-[var(--fg-muted)]">mm/hr</span>
                  </div>
                </div>
                <div className="rounded-2xl bg-[var(--fg-subtle)]/70 p-4 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
                    <Waves className="w-3.5 h-3.5 text-[#0D9488]" />
                    Arabian Sea Tide
                  </div>
                  <div className="font-mono text-2xl font-bold text-[var(--fg-ink)]">
                    3.4 <span className="text-xs font-normal text-[var(--fg-muted)]">m</span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--fg-border)] p-3.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-[var(--fg-muted)]">
                  <Activity className="w-4 h-4 text-[#059669]" />
                  <span>Arterial Graph Screened</span>
                </div>
                <span className="font-mono font-bold text-[var(--fg-ink)]">1,183 nodes</span>
              </div>
            </div>
          </div>
        </section>

        {/* Workspace Showcase */}
        <section id="workspaces" className="space-y-6">
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-[#0D9488]">
              Role-Isolated Workspaces
            </div>
            <h2 className="font-heading text-2xl font-bold text-[var(--fg-navy)]">
              Choose your FloodGuard Workspace
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Citizen Portal */}
            <div className="civic-card rounded-2xl p-6 flex flex-col justify-between gap-5 hover:-translate-y-0.5 transition-transform">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-teal-500/12 text-[#0D9488] flex items-center justify-center">
                    <Navigation className="w-5 h-5" />
                  </div>
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-[#059669]">
                    Citizen Access
                  </span>
                </div>
                <h3 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
                  Citizen Portal
                </h3>
                <p className="text-sm text-[var(--fg-muted)] leading-relaxed">
                  Check ward flood risk, compare safer vehicle-clearance routes, and submit
                  anonymous waterlogging reports.
                </p>
              </div>
              <Link
                href="/citizen"
                className="min-h-[44px] w-full rounded-xl bg-gradient-to-r from-teal-600 to-cyan-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:from-teal-700 hover:to-cyan-800 transition-all"
              >
                Open Citizen Portal <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {/* Emergency / Responder Ops */}
            <div className="civic-card rounded-2xl p-6 flex flex-col justify-between gap-5 hover:-translate-y-0.5 transition-transform">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-red-500/12 text-[#DC2626] flex items-center justify-center">
                    <Ambulance className="w-5 h-5" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-[#DC2626]">
                    <Lock className="w-3 h-3" /> Authorised Staff
                  </span>
                </div>
                <h3 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
                  Emergency / Responder Ops
                </h3>
                <p className="text-sm text-[var(--fg-muted)] leading-relaxed">
                  Hospital isolation screening, ambulance corridor routing, and live incident
                  dispatch triage.
                </p>
              </div>
              <Link
                href="/dispatch"
                className="min-h-[44px] w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--fg-border)] transition-colors"
              >
                Open Emergency Ops <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {/* Civic Operations */}
            <div className="civic-card rounded-2xl p-6 flex flex-col justify-between gap-5 hover:-translate-y-0.5 transition-transform">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-xl bg-indigo-500/12 text-[#4F46E5] flex items-center justify-center">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2.5 py-1 text-[11px] font-semibold text-[#4F46E5]">
                    <Lock className="w-3 h-3" /> Authorised Staff
                  </span>
                </div>
                <h3 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
                  Civic Operations
                </h3>
                <p className="text-sm text-[var(--fg-muted)] leading-relaxed">
                  Ward-level arterial screening, What-If monsoon simulation lab, flood memory, and
                  operator audit logs.
                </p>
              </div>
              <Link
                href="/admin"
                className="min-h-[44px] w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[var(--fg-border)] transition-colors"
              >
                Open Civic Operations <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Compact Trust Footer */}
      <footer className="border-t border-[var(--fg-border)] bg-[var(--fg-surface)] py-5 px-4 sm:px-6 lg:px-10">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0D9488]" />
            Heuristic Risk Index v2.1 · 1,183 Arterial Nodes · Not an official BMC or 108 dispatch system
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
            <MapPin className="w-3 h-3" /> Greater Mumbai
          </span>
        </div>
      </footer>
    </div>
  );
}
