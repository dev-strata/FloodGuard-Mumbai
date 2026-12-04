'use client';

import React, { useMemo, useState } from 'react';
import {
  Hospital,
  MapPin,
  PhoneCall,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { MUMBAI_HOSPITALS_META } from '@shared/constants';
import type { MedicalIsolationResponse } from '@shared/types';
import { AnimatedButton } from '@/components/ui/Button';
import {
  Disclosure,
  ProvenanceBadge,
  StatusBadge,
} from '@/components/ui/Primitives';
import { OfflineSafeCheckCard } from '@/components/citizen/OfflineSafeCheckCard';
import type { CitizenPreferences } from '@/lib/citizenStorage';

interface CitizenHelpTabProps {
  isolation: MedicalIsolationResponse | null;
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
}

const HELPLINES = [
  { name: 'BMC Monsoon Helpline', number: '1916', note: 'Municipal waterlogging and civic assistance' },
  { name: 'Unified Emergency', number: '112', note: 'Police, fire and acute rescue emergencies' },
  { name: '108 Ambulance Service', number: '108', note: 'Direct medical dispatch' },
  { name: 'State Disaster Helpline', number: '1077', note: 'Regional monsoon and evacuation coordination' },
];

const SAFETY_ESSENTIALS = [
  'Avoid walking or driving through moving water above ankle height.',
  'Stay clear of open manholes, submerged dividers, and fallen electrical lines.',
  'Never enter flooded railway subways or underpasses when water is rising.',
  'Keep phone battery charged and share your ward/location before travel.',
];

function mapIsolationBadge(sev: 'accessible' | 'restricted' | 'isolated' | 'baseline') {
  if (sev === 'accessible') return { tone: 'success' as const, label: 'Modelled accessible' };
  if (sev === 'restricted') return { tone: 'warning' as const, label: 'Approach caution' };
  if (sev === 'baseline') return { tone: 'warning' as const, label: 'Approach caution' };
  return { tone: 'danger' as const, label: 'No clear graph route' };
}

export default function CitizenHelpTab({
  isolation,
  prefs,
  onUpdatePrefs,
}: CitizenHelpTabProps) {
  const [hospitalQuery, setHospitalQuery] = useState('');
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(null);

  const hospitalList = useMemo(() => {
    if (isolation?.hospitals && isolation.hospitals.length > 0) {
      return isolation.hospitals.map((h) => ({
        id: h.id,
        name: h.name,
        ward: h.ward,
        traumaLevel: h.traumaLevel,
        status: h.isolationSeverity as 'accessible' | 'restricted' | 'isolated',
        etaMins: h.nearestPassableEtaMins,
        blockedCount: h.blockedApproachesCount,
        isBaseline: false,
      }));
    }
    return MUMBAI_HOSPITALS_META.map((h) => ({
      id: h.id,
      name: h.name,
      ward: h.ward,
      traumaLevel: h.traumaLevel,
      status: 'baseline' as const,
      etaMins: null as number | null,
      blockedCount: null as number | null,
      isBaseline: true,
    }));
  }, [isolation]);

  const filteredHospitals = useMemo(() => {
    const q = hospitalQuery.trim().toLowerCase();
    if (!q) return hospitalList;
    return hospitalList.filter(
      (h) => h.name.toLowerCase().includes(q) || h.ward.toLowerCase().includes(q)
    );
  }, [hospitalList, hospitalQuery]);

  const accessibleAlternative = useMemo(
    () => hospitalList.find((h) => h.status === 'accessible') ?? null,
    [hospitalList]
  );

  const firstHospitalName = hospitalList[0]?.name ?? null;

  return (
    <div className="space-y-5">
      {/* 1. Emergency Contacts */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
            Emergency Contacts
          </h1>
          <span className="text-xs text-[var(--fg-secondary)]">
            External dial only. FloodGuard does not call or dispatch.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {HELPLINES.map((h) => (
            <a
              key={h.number}
              href={`tel:${h.number}`}
              className="min-h-[52px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--fg-border)]/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
            >
              <div>
                <div className="text-sm font-bold text-[var(--fg-ink)]">{h.name}</div>
                <div className="text-[11px] text-[var(--fg-secondary)]">{h.note}</div>
              </div>
              <span className="inline-flex items-center gap-1.5 font-mono text-base font-bold text-[var(--fg-teal)] shrink-0">
                <PhoneCall className="w-4 h-4" />
                {h.number}
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* 2. Safety Essentials */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--fg-teal)]" />
          <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
            Safety Essentials
          </h2>
        </div>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[var(--fg-secondary)]">
          {SAFETY_ESSENTIALS.map((tip) => (
            <li key={tip} className="rounded-md bg-[var(--fg-subtle)] p-3 leading-relaxed">
              {tip}
            </li>
          ))}
        </ul>
      </section>

      {/* 3. Offline Safe-Check */}
      <OfflineSafeCheckCard
        ward={prefs.neighbourhoodId || 'Mumbai'}
        nearestLandmark={prefs.neighbourhoodId ? `${prefs.neighbourhoodId} Area` : 'Mumbai Arterial'}
        nearestHospitalName={firstHospitalName}
      />

      {/* 4. Hospital Reference Directory */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hospital className="w-4 h-4 text-[var(--fg-teal)]" />
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Hospital Reference Directory
            </h2>
          </div>
          {!isolation?.hospitals?.length && (
            <ProvenanceBadge status="offline" offlineMode />
          )}
        </div>

        <p className="text-xs text-[var(--fg-secondary)]">
          Graph screening only. Not live bed availability, not confirmed accepting patients.
        </p>

        <div className="relative">
          <Search className="w-4 h-4 text-[var(--fg-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={hospitalQuery}
            onChange={(e) => setHospitalQuery(e.target.value)}
            placeholder="Search hospital name or ward..."
            aria-label="Search hospital name or ward"
            className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] pl-9 pr-3 text-xs text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
          />
        </div>

        <div className="divide-y divide-[var(--fg-border)]">
          {filteredHospitals.map((h) => {
            const badge = mapIsolationBadge(h.status);
            const selected = selectedHospitalId === h.id;
            const isRestrictedOrIsolated = h.status === 'restricted' || h.status === 'isolated';

            return (
              <div key={h.id} className="py-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => setSelectedHospitalId(selected ? null : h.id)}
                      className="text-left text-sm font-bold text-[var(--fg-ink)] hover:text-[var(--fg-teal)]"
                    >
                      {h.name}
                    </button>
                    <div className="text-xs text-[var(--fg-secondary)]">
                      Ward {h.ward} • {h.traumaLevel}
                      {h.etaMins !== null ? ` • Graph ETA ${Math.round(h.etaMins)} min` : ''}
                    </div>
                  </div>
                  <StatusBadge tone={badge.tone} label={badge.label} />
                </div>

                {selected && isRestrictedOrIsolated && accessibleAlternative && (
                  <div className="rounded-md bg-[var(--fg-subtle)] p-3 text-xs space-y-2">
                    <div className="font-semibold text-[var(--fg-ink)]">
                      Nearest graph-screened alternative: {accessibleAlternative.name}
                    </div>
                    <div className="text-[var(--fg-secondary)]">
                      Reason: lower approach exposure in the mapped graph
                      {accessibleAlternative.etaMins !== null
                        ? ` (Graph ETA ${Math.round(accessibleAlternative.etaMins)} min)`
                        : ''}
                      . Graph screening only. Not live bed availability, not confirmed accepting patients.
                    </div>
                    <AnimatedButton
                      size="sm"
                      variant="secondary"
                      leftIcon={<MapPin className="w-3.5 h-3.5" />}
                      onClick={() => setSelectedHospitalId(null)}
                    >
                      Inspect on map
                    </AnimatedButton>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Collapsed How FloodGuard Information Works + Text Size */}
      <Disclosure title="How FloodGuard information works">
        <p className="text-xs text-[var(--fg-secondary)] leading-relaxed">
          FloodGuard combines gridded weather forecasts, provisional coastal sea-level context, terrain elevation, and community observations. It is a decision-support prototype and does not replace official BMC, IMD, or 108 emergency services.
        </p>
      </Disclosure>

      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-[var(--fg-ink)]">Display Text Size</div>
          <div className="text-xs text-[var(--fg-secondary)]">Adjust reading size across Citizen tabs</div>
        </div>
        <div className="flex gap-2">
          <AnimatedButton
            size="sm"
            variant={prefs.textScale === 'standard' ? 'primary' : 'secondary'}
            onClick={() => onUpdatePrefs({ ...prefs, textScale: 'standard' })}
          >
            Standard
          </AnimatedButton>
          <AnimatedButton
            size="sm"
            variant={prefs.textScale === 'large' ? 'primary' : 'secondary'}
            onClick={() => onUpdatePrefs({ ...prefs, textScale: 'large' })}
          >
            Large
          </AnimatedButton>
        </div>
      </section>
    </div>
  );
}
