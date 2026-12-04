'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Hospital,
  PhoneCall,
  Search,
  ShieldCheck,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { MedicalIsolationResponse } from '@shared/types';
import { StatusBadge } from '@/components/ui/Primitives';
import { CollapsibleMethodology } from '@/components/ui/MotionPrimitives';
import type { CitizenPreferences } from '@/lib/citizenStorage';

interface CitizenHelpTabProps {
  isolation: MedicalIsolationResponse | null;
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
}

const HELPLINES = [
  {
    name: 'BMC Monsoon Helpline',
    number: '1916',
    note: 'Municipal waterlogging, tree falls & civic assistance',
  },
  {
    name: 'Unified Emergency',
    number: '112',
    note: 'Police, fire & acute rescue emergencies',
  },
  {
    name: '108 Ambulance Service',
    number: '108',
    note: 'Direct medical dispatch (FloodGuard does not dispatch)',
  },
  {
    name: 'State Disaster Helpline',
    number: '1077',
    note: 'Regional monsoon & evacuation coordination',
  },
];

const SAFETY_ESSENTIALS = [
  {
    title: 'Avoid Flooded Underpasses',
    desc: 'Subways like Hindmata, Andheri, and Khar can fill rapidly. Never drive into submerged dips.',
    icon: AlertTriangle,
    tone: 'text-[#DC2626] bg-red-500/10',
  },
  {
    title: 'Electrical Hazards',
    desc: 'Stay clear of fallen cables, submerged feeder pillars, and metal streetlamp poles.',
    icon: Zap,
    tone: 'text-[#D97706] bg-amber-500/10',
  },
  {
    title: 'Standing Water',
    desc: 'Open manholes and uneven drains are hidden beneath opaque water. Use a stick or turn back.',
    icon: ShieldCheck,
    tone: 'text-[#0D9488] bg-teal-500/10',
  },
  {
    title: 'Moving Water',
    desc: 'Even 15 cm of fast-flowing water can knock a pedestrian off balance; 30 cm can float a small car.',
    icon: WifiOff,
    tone: 'text-[#4F46E5] bg-indigo-500/10',
  },
];

export default function CitizenHelpTab({
  isolation,
  prefs,
  onUpdatePrefs,
}: CitizenHelpTabProps) {
  const [hospitalQuery, setHospitalQuery] = useState('');

  const filteredHospitals = useMemo(() => {
    const list = isolation?.hospitals ?? [];
    const q = hospitalQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.ward.toLowerCase().includes(q)
    );
  }, [isolation, hospitalQuery]);

  return (
    <div className="space-y-6">
      {/* High-Contrast Emergency Dial Grid */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#DC2626]">
            Immediate Assistance
          </div>
          <h2 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
            Emergency Helplines (Tap to Call)
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {HELPLINES.map((h) => (
            <a
              key={h.number}
              href={`tel:${h.number}`}
              className="group min-h-[88px] rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 p-4 flex flex-col justify-between gap-2 hover:border-[#DC2626]/50 hover:bg-red-500/5 transition-all"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-2xl font-bold text-[#DC2626]">{h.number}</span>
                <span className="min-h-[36px] min-w-[36px] rounded-xl bg-[#DC2626] text-white inline-flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                  <PhoneCall className="w-4 h-4" />
                </span>
              </div>
              <div>
                <div className="text-xs font-bold text-[var(--fg-ink)]">{h.name}</div>
                <div className="text-[11px] text-[var(--fg-muted)] leading-snug mt-0.5">
                  {h.note}
                </div>
              </div>
            </a>
          ))}
        </div>
      </section>

      {/* Safety Essentials 2x2 Grid */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <h2 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
          Monsoon Safety Essentials
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SAFETY_ESSENTIALS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-2xl bg-[var(--fg-subtle)]/60 p-4 flex items-start gap-3"
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.tone}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[var(--fg-ink)]">{item.title}</h3>
                  <p className="text-xs text-[var(--fg-muted)] leading-relaxed mt-1">
                    {item.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Searchable Hospital Reference Directory */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Hospital className="w-5 h-5 text-[#0D9488]" />
            <h2 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
              Hospital Reference Directory
            </h2>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[var(--fg-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={hospitalQuery}
              onChange={(e) => setHospitalQuery(e.target.value)}
              placeholder="Search hospital or ward..."
              className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 pl-9 pr-3 text-xs text-[var(--fg-ink)] focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
            />
          </div>
        </div>

        {filteredHospitals.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)] py-4">
            No hospital reference data available for this filter.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredHospitals.map((h) => (
              <div
                key={h.id}
                className="rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 p-3.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[var(--fg-ink)] truncate">{h.name}</div>
                  <div className="text-[11px] font-mono text-[var(--fg-muted)]">
                    Ward {h.ward}
                  </div>
                </div>
                <StatusBadge
                  tone={h.reachable ? 'verified' : 'reported'}
                  label={h.reachable ? 'Accessible' : 'Approach Caution'}
                  className="shrink-0 whitespace-nowrap"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Accessibility & Methodology */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--fg-ink)]">Display Text Size</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Adjust base readability across all Citizen tabs.
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)]">
            {(['standard', 'large'] as const).map((scale) => (
              <button
                key={scale}
                type="button"
                onClick={() => onUpdatePrefs({ ...prefs, textScale: scale })}
                className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold capitalize transition-colors ${
                  prefs.textScale === scale
                    ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm'
                    : 'text-[var(--fg-muted)]'
                }`}
              >
                {scale}
              </button>
            ))}
          </div>
        </div>

        <CollapsibleMethodology title="Methodology & Scientific Disclosures">
          FloodGuard Mumbai computes a heuristic arterial risk index (0–100) rather than a
          calibrated hydrodynamic flood-depth probability. Hospital statuses are reference
          screenings and do not replace official BMC or 108 dispatch systems.
        </CollapsibleMethodology>
      </section>
    </div>
  );
}
