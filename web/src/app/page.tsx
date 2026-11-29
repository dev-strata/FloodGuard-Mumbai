'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Shield,
  Ambulance,
  Building2,
  ArrowRight,
  Waves,
  CloudRain,
  Sun,
  Moon,
  CheckCircle2,
} from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';
import { DEMO_OPERATOR_PASSCODE, fetchTelemetry, setOperatorToken } from '@/lib/api';

interface PersonaCard {
  id: 'citizen' | 'dispatch' | 'admin';
  href: string;
  title: string;
  subtitle: string;
  badge: string;
  accent: string;
  borderHover: string;
  btnClass: string;
  icon: React.ReactNode;
  highlights: string[];
}

const PERSONA_CARDS: PersonaCard[] = [
  {
    id: 'citizen',
    href: '/citizen',
    title: 'Citizen Navigation',
    subtitle: 'Safe commuter routing & live street hazard reporting',
    badge: 'PUBLIC PORTAL',
    accent: 'text-sky-400 bg-sky-500/15 border-sky-500/30',
    borderHover: 'hover:border-sky-500/60',
    btnClass: 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-sky-500/25',
    icon: <Shield className="w-6 h-6 text-sky-400" />,
    highlights: [
      'Vehicle-clearance safe routing (2W, Sedan, SUV)',
      'Real-time flooded subway & underpass avoidance',
      'Anonymous citizen flood reporting with GPS pin',
    ],
  },
  {
    id: 'dispatch',
    href: '/dispatch',
    title: '108 Emergency Dispatch (Govt)',
    subtitle: 'Medical isolation corridors & ALS ambulance staging',
    badge: 'EMERGENCY OPS',
    accent: 'text-red-400 bg-red-500/15 border-red-500/30',
    borderHover: 'hover:border-red-500/60',
    btnClass: 'bg-red-500 hover:bg-red-400 text-white shadow-red-500/25',
    icon: <Ambulance className="w-6 h-6 text-red-400" />,
    highlights: [
      'Medical access screening across Mumbai wards',
      'Live hospital approach reachability & ETA status',
      'Candidate ambulance staging pins (Simulated)',
    ],
  },
  {
    id: 'admin',
    href: '/admin',
    title: 'BMC Civic Command',
    subtitle: 'Municipal ward directives, pumps & coastal outfalls',
    badge: 'CIVIC ADMIN',
    accent: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
    borderHover: 'hover:border-amber-500/60',
    btnClass: 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/25',
    icon: <Building2 className="w-6 h-6 text-amber-400" />,
    highlights: [
      'Incident triage workflow & evidence verification',
      'Rule-backed recommended ward directives (Simulated)',
      'What-if scenario compare & flood memory evaluation',
    ],
  },
];

export default function RoleGatewayPage() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  useEffect(() => {
    fetchTelemetry({})
      .then(setTelemetry)
      .catch(() => {
        // Backend may still be booting; gateway renders cleanly regardless
      });
  }, []);

  const isDark = theme === 'dark';

  return (
    <main
      className={`h-screen w-screen overflow-y-auto relative flex flex-col justify-between px-6 py-8 transition-colors ${
        isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      {/* Ambient Gradient Mesh */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-32 w-[520px] h-[520px] rounded-full bg-sky-500/10 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 w-[520px] h-[520px] rounded-full bg-red-500/10 blur-3xl" />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight leading-none">
              FloodGuard <span className="text-sky-400">Mumbai</span>
            </h1>
            <p className="text-[11px] opacity-60 uppercase tracking-widest mt-1">
              PS-03 Predictive Hydrology &amp; Emergency Gateway
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {telemetry && (
            <div
              className={`hidden sm:flex items-center gap-4 px-4 py-2 rounded-full border font-mono text-xs ${
                isDark
                  ? 'bg-slate-900/80 border-slate-800'
                  : 'bg-white border-slate-200 shadow-sm'
              }`}
            >
              <span className="text-[10px] font-mono uppercase opacity-70">
                {telemetry.provenance?.status || 'offline'}
              </span>
              <span className="flex items-center gap-1.5 text-sky-400 font-semibold">
                <CloudRain className="w-3.5 h-3.5" />
                {telemetry.rainfallMmHr.toFixed(1)} mm/hr
              </span>
              <span
                className={`flex items-center gap-1.5 font-semibold ${
                  telemetry.tidalLockActive ? 'text-red-400' : 'text-amber-400'
                }`}
              >
                <Waves className="w-3.5 h-3.5" />
                {telemetry.tideHeightM.toFixed(2)}m Tide
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label="Toggle Dark or Light Mode"
            className={`p-2.5 rounded-xl border transition-colors ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:text-slate-950 shadow-sm'
            }`}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Center Gateway Hero + 3 Persona Cards */}
      <section className="relative z-10 max-w-6xl w-full mx-auto my-auto py-8">
        <div className="max-w-2xl mb-8">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-400 text-xs font-semibold mb-4">
            Zero-OTP Instant Operational Entry • Greater Mumbai
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
            Select Your Command Persona
          </h2>
          <p className="text-sm sm:text-base opacity-70 mt-2.5 leading-relaxed">
            Real-time Tidal-Lock waterlogging intelligence tailored separately for Mumbai commuters,
            108 emergency ambulance dispatchers, and BMC municipal engineers.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {PERSONA_CARDS.map((card) => (
            <div
              key={card.id}
              className={`rounded-3xl border backdrop-blur-xl p-6 flex flex-col justify-between transition-all shadow-2xl ${
                isDark
                  ? `bg-slate-900/75 border-slate-800/90 ${card.borderHover}`
                  : `bg-white/90 border-slate-200 ${card.borderHover}`
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-5">
                  <div
                    className={`p-3 rounded-2xl border ${
                      isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    {card.icon}
                  </div>
                  <span
                    className={`font-mono text-[10px] font-bold px-2.5 py-1 rounded-full border ${card.accent}`}
                  >
                    {card.badge}
                  </span>
                </div>

                <h3 className="text-lg font-bold tracking-tight">{card.title}</h3>
                <p className="text-xs opacity-70 mt-1 leading-relaxed">{card.subtitle}</p>

                <ul className="mt-5 space-y-2.5">
                  {card.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs opacity-85">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                href={card.href}
                onClick={() => {
                  if (card.id === 'admin') {
                    setOperatorToken(DEMO_OPERATOR_PASSCODE);
                  }
                }}
                className={`mt-7 w-full py-3 px-4 rounded-2xl font-semibold text-xs flex items-center justify-center gap-2 shadow-lg transition-all ${card.btnClass}`}
              >
                <span>Quick Demo Login</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* Footer Note */}
      <footer className="relative z-10 max-w-6xl w-full mx-auto text-[11px] opacity-55 flex flex-wrap items-center justify-between gap-2">
        <span>Powered by Open-Meteo, OpenStreetMap, NetworkX Hydrology &amp; PostGIS</span>
        <span className="font-mono">Greater Mumbai Coastal Urban Basin Model</span>
      </footer>
    </main>
  );
}
