'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Ambulance,
  ArrowRight,
  Building2,
  CloudRain,
  Lock,
  Shield,
  Waves,
} from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';
import { fetchTelemetry } from '@/lib/api';
import { FreshnessIndicator } from '@/components/ui/Primitives';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';

export default function FloodGuardLandingPage() {
  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);

  useEffect(() => {
    fetchTelemetry({}).then(setTelemetry).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-[#F3F6F8] text-[#172B3A] flex flex-col justify-between">
      {/* Top Identity Header */}
      <header className="border-b border-[#DCE4E9] bg-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#102A43] text-white">
              <Shield className="w-5 h-5" />
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#102A43] leading-none">
                FloodGuard <span className="text-[#176B70]">Mumbai</span>
              </h1>
              <p className="text-xs font-medium text-[#627586] mt-1">
                PREDICT → OBSERVE → VERIFY → RESPOND → LEARN
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <FreshnessIndicator telemetry={telemetry} offlineMode={false} />
            {telemetry && (
              <div className="hidden sm:flex items-center gap-4 rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3.5 py-1.5 font-mono text-xs tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-[#176B70] font-semibold">
                  <CloudRain className="w-3.5 h-3.5" />
                  {telemetry.rainfallMmHr !== null ? `${telemetry.rainfallMmHr.toFixed(1)} mm/hr` : 'Rain N/A'}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#102A43] font-semibold">
                  <Waves className="w-3.5 h-3.5 text-[#627586]" />
                  {telemetry.tideHeightM !== null ? `${telemetry.tideHeightM.toFixed(2)} m MSL context` : 'Tide N/A'}
                </span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl w-full px-4 sm:px-6 py-10 space-y-8">
        <section className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#176B70]/25 bg-[#E6F4F4] px-3 py-1 text-xs font-semibold text-[#115256]">
            Citizen-Powered Urban Flood Intelligence Network
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#102A43]">
            Know before you go. Report what you see. Help your community respond.
          </h2>
          <p className="text-base text-[#627586] leading-relaxed">
            Inspect Greater Mumbai heuristic flood screening, compare lower-exposure travel routes, track anonymous street observations from reported to verified states, and coordinate emergency or civic assessments through one connected backend.
          </p>
        </section>

        <WeatherSummaryCard telemetry={telemetry} />

        {/* Workspace Entry Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Primary Public Citizen Card */}
          <div className="lg:col-span-6 rounded-2xl border-2 border-[#176B70] bg-white p-6 shadow-sm flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="p-2.5 rounded-xl bg-[#E6F4F4] text-[#176B70]">
                  <Shield className="w-6 h-6" />
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4F4] px-3 py-1 text-xs font-semibold text-[#115256]">
                  <Lock className="w-3 h-3" /> CITIZEN SIGN-IN REQUIRED
                </span>
              </div>
              <h3 className="text-xl font-bold text-[#102A43]">Citizen Flood Intelligence</h3>
              <p className="text-sm text-[#627586] leading-relaxed">
                Everyday monsoon guidance for Mumbai residents, commuters, and families — check local risk freshness, compare journey exposure, view nearby observations, and submit or track anonymous reports.
              </p>
              <ul className="space-y-1.5 text-sm text-[#172B3A]">
                <li>• Neighbourhood situation summary &amp; short-term weather outlook</li>
                <li>• Travel exposure comparison (Fastest vs. Lower Exposure)</li>
                <li>• Community feed, confirmation &amp; offline-ready report queue</li>
                <li>• Categorised advisories, Mumbai helplines &amp; safety help</li>
              </ul>
            </div>

            <Link
              href="/citizen"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#176B70] px-5 py-3 text-sm font-semibold text-white hover:bg-[#115256] transition-colors"
            >
              <span>Open Citizen Platform</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {/* Authorised Operator Workspaces */}
          <div className="lg:col-span-6 grid grid-cols-1 gap-5">
            <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="p-2 rounded-xl bg-[#FCEBE9] text-[#C65B50]">
                    <Ambulance className="w-5 h-5" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#DCE4E9] bg-[#F8FAFB] px-2.5 py-1 text-[11px] font-semibold text-[#627586]">
                    <Lock className="w-3 h-3" /> Authorised Sign-In Required
                  </span>
                </div>
                <h3 className="text-lg font-bold text-[#102A43]">Emergency / Responder Ops</h3>
                <p className="text-xs text-[#627586] leading-relaxed">
                  Authorised incident intake queue, hospital graph reachability screening, operational route exposure comparison, situation layers, and immutable activity logs.
                </p>
              </div>
              <Link
                href="/dispatch"
                className="inline-flex items-center justify-between rounded-xl border border-[#102A43] bg-white px-4 py-2.5 text-sm font-semibold text-[#102A43] hover:bg-[#102A43] hover:text-white transition-colors"
              >
                <span>Open Emergency Operations</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="p-2 rounded-xl bg-[#FDF5E6] text-[#9A670F]">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#DCE4E9] bg-[#F8FAFB] px-2.5 py-1 text-[11px] font-semibold text-[#627586]">
                    <Lock className="w-3 h-3" /> Authorised Sign-In Required
                  </span>
                </div>
                <h3 className="text-lg font-bold text-[#102A43]">Civic Operations &amp; Evidence Review</h3>
                <p className="text-xs text-[#627586] leading-relaxed">
                  Ward screening overview, report verification vs. operational status management, simulated playbook assessments, What-If scenario comparison, flood memory &amp; audit logs.
                </p>
              </div>
              <Link
                href="/admin"
                className="inline-flex items-center justify-between rounded-xl border border-[#102A43] bg-white px-4 py-2.5 text-sm font-semibold text-[#102A43] hover:bg-[#102A43] hover:text-white transition-colors"
              >
                <span>Open Civic Operations</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-[#DCE4E9] bg-white px-4 sm:px-6 py-4">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-2 text-xs text-[#627586]">
          <span>
            FloodGuard Mumbai (PS-03) — Research Prototype • Heuristic Risk Index v2.1 • Arterial Graph 1,183 nodes
          </span>
          <span>Not an official BMC or 108 dispatch system</span>
        </div>
      </footer>
    </div>
  );
}
