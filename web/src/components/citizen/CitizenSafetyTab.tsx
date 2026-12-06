'use client';

import React, { useState } from 'react';
import { Bell, PhoneCall } from 'lucide-react';
import type {
  CitizenFloodReport,
  HotspotStatus,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  TelemetryCondition,
} from '@shared/types';
import type { CitizenPreferences } from '@/lib/citizenStorage';
import { SlidingTabPill } from '@/components/ui/MotionPrimitives';
import CitizenAlertsTab from '@/components/citizen/CitizenAlertsTab';
import CitizenHelpTab from '@/components/citizen/CitizenHelpTab';

interface CitizenSafetyTabProps {
  telemetry: TelemetryCondition | null;
  hotspots: HotspotStatus[];
  publicIncidents: PublicIncidentSummary[];
  reports: CitizenFloodReport[];
  isolation: MedicalIsolationResponse | null;
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
  onSelectReport?: (reportId: string) => void;
}

export default function CitizenSafetyTab({
  telemetry,
  hotspots,
  publicIncidents,
  reports,
  isolation,
  prefs,
  onUpdatePrefs,
  onSelectReport,
}: CitizenSafetyTabProps) {
  const [subTab, setSubTab] = useState<'alerts' | 'help'>('alerts');

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Animated Segmented Bar: Alerts & Ward Watch | Help, Safe-Check & Hospitals */}
      <div className="relative grid grid-cols-2 w-full sm:w-auto sm:inline-grid rounded-2xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)]">
        <button
          type="button"
          onClick={() => setSubTab('alerts')}
          className={`relative z-10 min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors ${
            subTab === 'alerts' ? 'text-[var(--fg-ink)]' : 'text-[var(--fg-muted)]'
          }`}
        >
          {subTab === 'alerts' && <SlidingTabPill layoutId="safety-subtab-pill" />}
          <Bell className="w-3.5 h-3.5" />
          <span>Alerts &amp; Ward Watch</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('help')}
          className={`relative z-10 min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors ${
            subTab === 'help' ? 'text-[var(--fg-ink)]' : 'text-[var(--fg-muted)]'
          }`}
        >
          {subTab === 'help' && <SlidingTabPill layoutId="safety-subtab-pill" />}
          <PhoneCall className="w-3.5 h-3.5" />
          <span>Help &amp; Hospitals</span>
        </button>
      </div>

      {subTab === 'alerts' ? (
        <CitizenAlertsTab
          telemetry={telemetry}
          hotspots={hotspots}
          publicIncidents={publicIncidents}
          reports={reports}
          offlineMode={false}
          submittedHistory={[]}
          prefs={prefs}
          onUpdatePrefs={onUpdatePrefs}
        />
      ) : (
        <CitizenHelpTab
          isolation={isolation}
          prefs={prefs}
          onUpdatePrefs={onUpdatePrefs}
        />
      )}
    </div>
  );
}
