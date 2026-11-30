'use client';

import React from 'react';
import {
  AlertTriangle,
  Hospital,
  Info,
  PhoneCall,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type { MedicalIsolationResponse } from '@shared/types';
import { SectionHeader, StatusBadge } from '@/components/ui/Primitives';
import type { CitizenPreferences } from '@/lib/citizenStorage';

interface CitizenHelpTabProps {
  isolation: MedicalIsolationResponse | null;
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
}

const HELPLINES = [
  { name: 'BMC Monsoon & Disaster Helpline', number: '1916', note: 'Municipal waterlogging, tree falls & civic assistance' },
  { name: 'Emergency Response Support (Unified)', number: '112', note: 'Police, fire & acute rescue emergencies' },
  { name: '108 Maharashtra Ambulance Service', number: '108', note: 'Medical emergency dispatch (Dial directly; FloodGuard does NOT dispatch ambulances)' },
  { name: 'State Disaster Helpline / Collectorate', number: '1077', note: 'Regional monsoon & evacuation coordination' },
];

export default function CitizenHelpTab({
  isolation,
  prefs,
  onUpdatePrefs,
}: CitizenHelpTabProps) {
  return (
    <div className="space-y-6">
      <SectionHeader
        title="Flood Safety Guidance & Help"
        subtitle="Practical urban monsoon precautions, Mumbai helplines, facility disclaimers, and transparent methodology notes."
      />

      {/* A. Flood Safety Guidance */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#D69A35]" />
          <span>Street Waterlogging Safety Essentials</span>
        </h3>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-[#172B3A]">
          <li className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <strong className="text-[#102A43]">Avoid flooded underpasses &amp; subways:</strong> Depth inside railway or road subways increases rapidly and hides stalled vehicles and open chambers.
          </li>
          <li className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <strong className="text-[#102A43]">Never assume standing water is shallow:</strong> FloodGuard does not prescribe universal safe wading depths; vehicle stability depends on bow-waves, current, and unseen potholes.
          </li>
          <li className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <strong className="text-[#102A43]">Watch for electrical hazards:</strong> Keep well clear of feeder pillars, streetlamp poles, fallen cables, and submerged junction boxes.
          </li>
          <li className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <strong className="text-[#102A43]">Respect moving water &amp; official instructions:</strong> Move to higher ground away from open nallahs and follow traffic police / BMC barricades immediately.
          </li>
        </ul>
      </section>

      {/* B. Emergency Helplines */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-[#C65B50]" />
            <span>Official Mumbai Emergency Numbers</span>
          </h3>
          <StatusBadge tone="unknown" label="EXTERNAL DIAL ONLY" />
        </div>
        <p className="text-xs text-[#8A2E25] bg-[#FCEBE9] border border-[#C65B50]/30 rounded-xl px-3 py-2">
          <strong>Important Disclosure:</strong> FloodGuard Mumbai is an informational research prototype. Submitting a report or viewing this page does <strong>not</strong> notify or dispatch 108 ambulances or BMC emergency crews. Always dial official emergency numbers directly during emergencies.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {HELPLINES.map((h) => (
            <div key={h.number} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-[#102A43]">{h.name}</div>
                <div className="text-xs text-[#627586] mt-0.5">{h.note}</div>
              </div>
              <a
                href={`tel:${h.number}`}
                className="shrink-0 rounded-xl bg-[#102A43] px-3.5 py-2 font-mono text-sm font-bold text-white hover:bg-[#172B3A]"
              >
                {h.number}
              </a>
            </div>
          ))}
        </div>
      </section>

      {/* C. Nearby Hospitals Reference */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <Hospital className="w-4 h-4 text-[#176B70]" />
            <span>Mumbai Major Hospitals Reference</span>
          </h3>
          <StatusBadge tone="modelled" label="GRAPH SCREENING ONLY" />
        </div>
        <p className="text-xs text-[#627586]">
          Showing a hospital below indicates only that it exists in our reference list with a graph-based road approach screening. It does <strong>not</strong> guarantee current ER capacity, facility hours, or road passability.
        </p>
        {isolation?.hospitals ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {isolation.hospitals.slice(0, 9).map((h) => (
              <div key={h.id} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-1">
                <div className="font-semibold text-[#102A43]">{h.name}</div>
                <div className="text-[#627586]">
                  Ward {h.ward} • {h.traumaLevel}
                </div>
                <StatusBadge
                  tone={
                    h.isolationSeverity === 'accessible'
                      ? 'accessible'
                      : h.isolationSeverity === 'restricted'
                      ? 'restricted'
                      : 'isolated'
                  }
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-[#627586]">Hospital screening reference loads when backend telemetry is reachable.</div>
        )}
      </section>

      {/* D & E. How FloodGuard Works + Offline Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#176B70]" />
            <span>How FloodGuard Information Works</span>
          </h3>
          <dl className="space-y-2.5 text-xs text-[#172B3A]">
            <div>
              <dt className="font-semibold text-[#102A43]">Modelled Risk (v2.1-heuristic)</dt>
              <dd className="text-[#627586] mt-0.5">
                Combines gridded Open-Meteo weather forecasts, approximate sea-level context, DEM elevation/slope proxies, and road structure class into a 0–100 index. It is not calibrated probability or depth in cm.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#102A43]">Citizen Observation vs. Corroboration vs. Verification</dt>
              <dd className="text-[#627586] mt-0.5">
                Single reports appear immediately as REPORTED (unverified). Multiple distinct nearby submissions promote to CORROBORATED. Only authenticated civic reviewers can mark a report OPERATOR VERIFIED.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#102A43]">Geographic Coverage Limitation</dt>
              <dd className="text-[#627586] mt-0.5">
                The routing graph covers major Greater Mumbai arterial corridors (1,183 nodes / 1,968 edges) and lacks verified underground stormwater drainage capacities across corridors.
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-[#D69A35]" />
            <span>Offline Mode &amp; Accessibility Settings</span>
          </h3>
          <p className="text-xs text-[#627586] leading-relaxed">
            When offline, FloodGuard uses cached telemetry or the built-in heavy-monsoon baseline snapshot clearly labelled OFFLINE BASELINE. Citizen flood reports submitted while offline save locally under a unique UUID (`Saved on this device — waiting to sync`) and upload idempotently without duplicating once connectivity returns.
          </p>

          <div className="pt-2 border-t border-[#DCE4E9] space-y-3">
            <div>
              <div className="text-xs font-semibold text-[#102A43] mb-1.5">Display Text Size</div>
              <div className="flex gap-2">
                {(['standard', 'large'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onUpdatePrefs({ ...prefs, textScale: sz })}
                    className={`rounded-xl border px-3.5 py-2 text-xs font-semibold capitalize ${
                      prefs.textScale === sz
                        ? 'border-[#176B70] bg-[#E6F4F4] text-[#115256]'
                        : 'border-[#DCE4E9] bg-[#F8FAFB] text-[#627586]'
                    }`}
                  >
                    {sz} Text
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs text-[#627586] flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 text-[#176B70] mt-0.5" />
              <span>
                <strong>Language Disclosure:</strong> FloodGuard interface &amp; risk explanations are currently authored strictly in English so dynamic API guidance, provenance warnings, and forms remain consistent without partial untranslated controls.
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
