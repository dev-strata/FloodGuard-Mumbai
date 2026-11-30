'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CloudRain,
  Info,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  PublicIncidentSummary,
  TelemetryCondition,
} from '@shared/types';
import {
  EmptyState,
  SectionHeader,
  StatusBadge,
  evidenceToBadgeTone,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';
import {
  formatRelativeIstTime,
  type CitizenPreferences,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';

interface CitizenAlertsTabProps {
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  submittedHistory: SubmittedReportRecord[];
  prefs: CitizenPreferences;
  onUpdatePrefs: (next: CitizenPreferences) => void;
}

export default function CitizenAlertsTab({
  telemetry,
  offlineMode,
  hotspots,
  reports,
  publicIncidents,
  submittedHistory,
  prefs,
  onUpdatePrefs,
}: CitizenAlertsTabProps) {
  const [selectedDetail, setSelectedDetail] = useState<{
    title: string;
    category: string;
    source: string;
    time: string;
    body: string;
  } | null>(null);

  const highRiskSpots = hotspots.filter((h) => h.riskScore >= 50);
  const freshnessTone = telemetryToBadgeTone(telemetry?.provenance?.status, offlineMode);
  const watchSet = new Set(prefs.alertWatchWards);

  const toggleWardWatch = (ward: string) => {
    const next = watchSet.has(ward)
      ? prefs.alertWatchWards.filter((w) => w !== ward)
      : [...prefs.alertWatchWards, ward];
    onUpdatePrefs({ ...prefs, alertWatchWards: next });
  };

  const uniqueWards = Array.from(new Set(MUMBAI_NEIGHBOURHOODS.map((n) => n.ward)));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Alerts & Advisories"
        subtitle="Each category below distinguishes official statutory sources, operator reviews, model forecasts, and community observations."
      />

      {/* 1. Official Alerts (Honest Empty / Disconnected State) */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#C65B50]" />
            <span>1. Official Municipal / Meteorological Alerts</span>
          </h3>
          <StatusBadge tone="unavailable" label="NO OFFICIAL FEED" />
        </div>
        <EmptyState
          title="No official BMC or IMD warning feed is connected"
          description="FloodGuard Mumbai is a research prototype and does not mirror live statutory IMD Red/Orange warnings or BMC press bulletins. Always verify official evacuation or closure orders via BMC Disaster Control (1916) and IMD Mumbai."
        />
      </section>

      {/* 2. Operator-Reviewed Advisories */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#C65B50]" />
            <span>2. Operator-Reviewed Incident Advisories ({publicIncidents.length})</span>
          </h3>
          <StatusBadge tone="verified" label="OPERATOR REVIEWED" />
        </div>
        {publicIncidents.length === 0 ? (
          <EmptyState
            title="No active operator-reviewed advisories"
            description="No public incident tickets are currently flagged for citizen visibility."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {publicIncidents.map((inc) => (
              <div
                key={inc.id}
                className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#102A43]">{inc.title}</div>
                    <div className="text-xs text-[#627586]">
                      Ward {inc.ward} • {inc.locationName}
                    </div>
                  </div>
                  <StatusBadge tone={evidenceToBadgeTone(inc.evidenceClassification)} />
                </div>
                <div className="flex items-center justify-between text-xs text-[#627586]">
                  <span className="font-mono tabular-nums">{formatRelativeIstTime(inc.updatedAt)}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDetail({
                        title: inc.title,
                        category: 'Operator-Reviewed Update',
                        source: `Civic Triage Queue (Status: ${inc.status})`,
                        time: inc.updatedAt,
                        body: `Public summary for ${inc.locationName} (Ward ${inc.ward}). Evidence classification: ${inc.evidenceClassification}.`,
                      })
                    }
                    className="font-semibold text-[#176B70] hover:underline"
                  >
                    View details
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Forecast-Based Advisories */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <CloudRain className="w-4 h-4 text-[#176B70]" />
            <span>3. Forecast &amp; Model-Based Advisories ({highRiskSpots.length})</span>
          </h3>
          <StatusBadge tone={freshnessTone} />
        </div>
        {!prefs.enableAdvisoryBanners ? (
          <p className="text-xs text-[#627586]">Forecast-based advisory banners are paused in your preferences below.</p>
        ) : highRiskSpots.length === 0 ? (
          <EmptyState
            title="No corridors currently exceed elevated modelled risk (≥ 50/100)"
            description="Under current weather model inputs, major arterial hotspots are below the elevated heuristic threshold."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {highRiskSpots.slice(0, 6).map((spot) => (
              <div
                key={spot.id}
                className="rounded-xl border border-[#D69A35]/35 bg-[#FDF5E6]/50 p-3.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#102A43]">{spot.name}</div>
                    <div className="text-xs text-[#627586]">Ward {spot.ward}</div>
                  </div>
                  <StatusBadge tone="modelled" label={`RISK ${spot.riskScore.toFixed(0)}/100`} />
                </div>
                <p className="text-xs text-[#85580A]">{spot.recommendedAction}</p>
                <div className="text-[11px] text-[#627586]">
                  Source: {telemetry?.provenance?.source || 'Modelled screening'} (Not physical rain gauge)
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4 & 5. Community Updates + Personal Report Status */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#D97706]" />
            <span>4. Community Situation Updates</span>
          </h3>
          {reports.length === 0 ? (
            <EmptyState
              title="No active community updates"
              description="Recent citizen observations from your selected wards will appear here."
            />
          ) : (
            <div className="space-y-2">
              {reports.slice(0, 4).map((r) => (
                <div key={r.id} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-[#102A43]">{r.locationName} (Ward {r.ward})</span>
                    <StatusBadge tone={evidenceToBadgeTone(r.evidenceStatus)} />
                  </div>
                  <p className="text-[#627586]">{r.description}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
          <h3 className="text-base font-semibold text-[#102A43] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#176B70]" />
            <span>5. Personal Report Status Updates</span>
          </h3>
          {submittedHistory.length === 0 ? (
            <EmptyState
              title="No submitted reports to track"
              description="Reports submitted from this browser show queueing and verification updates here."
            />
          ) : (
            <div className="space-y-2">
              {submittedHistory.slice(0, 4).map((h) => (
                <div key={h.clientReportId} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs flex justify-between items-center gap-2">
                  <div>
                    <div className="font-semibold text-[#102A43]">{h.locationName}</div>
                    <div className="font-mono text-[#627586] tabular-nums">{formatRelativeIstTime(h.submittedAt)}</div>
                  </div>
                  <StatusBadge
                    tone={
                      !h.synced
                        ? 'offline'
                        : h.operationalStatus === 'resolved'
                        ? 'resolved'
                        : evidenceToBadgeTone(
                            h.evidenceStatus === 'queued_offline' ? 'reported' : h.evidenceStatus
                          )
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Preferences */}
      <section className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-4">
        <div>
          <h3 className="text-base font-semibold text-[#102A43]">In-App Alert Preferences</h3>
          <p className="text-xs text-[#627586] mt-0.5">
            Controls which local wards and advisories are emphasised inside FloodGuard. Browser/device OS push notifications are not enabled in this prototype.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {uniqueWards.map((w) => {
            const active = watchSet.has(w);
            return (
              <button
                key={w}
                type="button"
                onClick={() => toggleWardWatch(w)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#176B70] bg-[#E6F4F4] text-[#115256]'
                    : 'border-[#DCE4E9] bg-white text-[#627586]'
                }`}
              >
                Ward {w} {active ? '✓' : ''}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-4 text-sm text-[#172B3A]">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.enableAdvisoryBanners}
              onChange={(e) =>
                onUpdatePrefs({ ...prefs, enableAdvisoryBanners: e.target.checked })
              }
              className="rounded border-[#DCE4E9]"
            />
            <span>Show forecast-based corridor advisories</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.enableCommunityUpdates}
              onChange={(e) =>
                onUpdatePrefs({ ...prefs, enableCommunityUpdates: e.target.checked })
              }
              className="rounded border-[#DCE4E9]"
            />
            <span>Show community observation updates</span>
          </label>
        </div>
      </section>

      {selectedDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A43]/45 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-xl space-y-3">
            <div className="text-xs font-semibold uppercase text-[#176B70]">
              {selectedDetail.category}
            </div>
            <h4 className="text-base font-semibold text-[#102A43]">{selectedDetail.title}</h4>
            <p className="text-sm text-[#172B3A] leading-relaxed">{selectedDetail.body}</p>
            <div className="text-xs text-[#627586] border-t border-[#DCE4E9] pt-2">
              <div className="flex items-center gap-1">
                <Info className="w-3.5 h-3.5" /> Source: {selectedDetail.source}
              </div>
              <div className="font-mono mt-0.5">{formatRelativeIstTime(selectedDetail.time)}</div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-xl bg-[#102A43] px-4 py-2 text-xs font-semibold text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
