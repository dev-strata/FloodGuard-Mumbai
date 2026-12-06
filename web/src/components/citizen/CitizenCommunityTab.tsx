'use client';

import React, { useMemo, useState } from 'react';
import {
  MapPin,
  PlusCircle,
  Search,
  ThumbsUp,
  Users,
} from 'lucide-react';
import type {
  CitizenFloodReport,
  HazardType,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  TelemetryCondition,
} from '@shared/types';
import MapCanvas from '@/components/MapCanvas';
import { AnimatedButton } from '@/components/ui/Button';
import { SegmentedTabs } from '@/components/ui/MotionPrimitives';
import {
  EmptyState,
  MapLegendPanel,
  ProvenanceBadge,
  StatusBadge,
  evidenceToBadgeTone,
} from '@/components/ui/Primitives';
import {
  formatRelativeIstTime,
  haversineDistanceKm,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';
import { getLabelEntry } from '@/lib/labels';

interface CitizenCommunityTabProps {
  selectedArea: { id: string; name: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  confirmedReportIds: string[];
  submittedHistory: SubmittedReportRecord[];
  selectedReport: CitizenFloodReport | null;
  onSelectReport: (rep: CitizenFloodReport | null) => void;
  onConfirmObservation: (reportId: string) => Promise<void>;
  onOpenReportModal: () => void;
}

type CommunityFilter = 'all' | HazardType | 'corroborated' | 'verified';

const FILTER_OPTIONS: Array<{ id: CommunityFilter; label: string }> = [
  { id: 'all', label: 'All Reports' },
  { id: 'waterlogging', label: 'Waterlogging' },
  { id: 'subway_flood', label: 'Subway / Underpass' },
  { id: 'drain_overflow', label: 'Drain Overflow' },
  { id: 'road_closure', label: 'Road Obstruction' },
  { id: 'corroborated', label: 'Corroborated' },
  { id: 'verified', label: 'Operator Verified' },
];

export default function CitizenCommunityTab({
  selectedArea,
  userLocation,
  telemetry,
  offlineMode,
  riskGrid,
  hotspots,
  reports,
  publicIncidents,
  confirmedReportIds,
  onSelectReport,
  onConfirmObservation,
  onOpenReportModal,
}: CitizenCommunityTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<CommunityFilter>('all');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const refPoint = userLocation || { lat: selectedArea.lat, lng: selectedArea.lng };

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports
      .filter((r) => {
        if (filter === 'corroborated') return r.evidenceStatus === 'corroborated';
        if (filter === 'verified') return r.evidenceStatus === 'verified';
        if (filter !== 'all') return r.hazardType === filter;
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        return (
          r.locationName.toLowerCase().includes(q) ||
          (r.ward || '').toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q)
        );
      })
      .map((rep) => ({
        rep,
        distKm: haversineDistanceKm(refPoint.lat, refPoint.lng, rep.lat, rep.lng),
      }))
      .sort((a, b) => a.distKm - b.distKm);
  }, [reports, filter, searchQuery, refPoint]);

  const corroboratedCount = reports.filter((r) => r.evidenceStatus === 'corroborated').length;
  const verifiedCount = reports.filter((r) => r.evidenceStatus === 'verified').length;
  const provenanceStatus = telemetry?.provenance?.status ?? 'unavailable';

  const handleConfirm = async (reportId: string) => {
    setConfirmingId(reportId);
    try {
      await onConfirmObservation(reportId);
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Counters */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
              Community Flood Watch
            </h1>
            <p className="text-xs text-[var(--fg-secondary)]">
              Corroborated by community reports. Not an official verification.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <ProvenanceBadge status={provenanceStatus} offlineMode={offlineMode} />
            <AnimatedButton
              variant="primary"
              size="sm"
              className="hidden md:inline-flex"
              leftIcon={<PlusCircle className="w-4 h-4" />}
              onClick={onOpenReportModal}
            >
              Report
            </AnimatedButton>
          </div>
        </div>

        <div className="rounded-md bg-[var(--fg-subtle)] grid grid-cols-3 divide-x divide-[var(--fg-border)] text-xs">
          <div className="p-3">
            <div className="text-[var(--fg-secondary)]">Active</div>
            <div className="font-mono tabular-nums text-base font-bold text-[var(--fg-ink)]">{reports.length}</div>
          </div>
          <div className="p-3">
            <div className="text-[var(--fg-secondary)]">Corroborated</div>
            <div className="font-mono tabular-nums text-base font-bold text-[var(--fg-ink)]">{corroboratedCount}</div>
          </div>
          <div className="p-3">
            <div className="text-[var(--fg-secondary)]">Operator verified</div>
            <div className="font-mono tabular-nums text-base font-bold text-[var(--fg-ink)]">{verifiedCount}</div>
          </div>
        </div>

        {/* Search & View Switch */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="relative w-full sm:flex-1 sm:min-w-[220px]">
            <Search className="w-4 h-4 text-[var(--fg-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search street, landmark, or ward..."
              aria-label="Search street, landmark, or ward"
              className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] pl-9 pr-3 text-xs text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
            />
          </div>

          <SegmentedTabs
            ariaLabel="Community view mode"
            layoutId="community-view-tabs"
            className="w-full grid grid-cols-2 sm:w-auto sm:inline-flex"
            value={viewMode}
            onChange={(v) => setViewMode(v as 'list' | 'map')}
            items={[
              { id: 'list', label: 'List', icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'map', label: 'Map', icon: <MapPin className="w-3.5 h-3.5" /> },
            ]}
          />
        </div>

        {/* Filter chips (rounded-md) */}
        <div className="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:gap-1.5 sm:pb-0">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 rounded-md border text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[var(--fg-teal)] bg-[var(--fg-teal-soft)] text-[var(--fg-ink)]'
                    : 'border-[var(--fg-border)] bg-[var(--fg-subtle)] text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {viewMode === 'map' ? (
        <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-3">
          <div className="h-[380px] rounded-md overflow-hidden border border-[var(--fg-border)]">
            <MapCanvas
              role="citizen"
              riskGrid={riskGrid}
              hotspots={hotspots}
              reports={filteredReports.map((x) => x.rep)}
              publicIncidents={publicIncidents}
              routeResult={null}
              isolation={null}
              pickMode={null}
              originCoord={null}
              destCoord={null}
              userLocation={userLocation}
              selectedEdgeId={null}
              onMapClick={() => {}}
            />
          </div>
          <MapLegendPanel />
        </section>
      ) : filteredReports.length === 0 ? (
        <EmptyState
          icon={<Users className="w-5 h-5" />}
          title="No matching reports in this view and time window."
          description="This does not mean there is no flooding."
          action={
            <AnimatedButton
              size="sm"
              variant="secondary"
              onClick={() => {
                setSearchQuery('');
                setFilter('all');
              }}
            >
              Reset Filters
            </AnimatedButton>
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredReports.map(({ rep, distKm }) => {
            const alreadyConfirmed = confirmedReportIds.includes(rep.id);
            const canConfirm =
              !offlineMode &&
              rep.operationalStatus === 'active' &&
              rep.evidenceStatus !== 'rejected' &&
              !alreadyConfirmed;

            return (
              <article
                key={rep.id}
                className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-bold text-[var(--fg-ink)]">{rep.locationName}</h2>
                    <div className="text-xs text-[var(--fg-secondary)]">
                      {getLabelEntry(rep.hazardType).label} • Ward {rep.ward || 'Mumbai'} ({rep.lat.toFixed(4)}, {rep.lng.toFixed(4)}) • {distKm.toFixed(1)} km away
                    </div>
                    <div className="text-[11px] font-medium text-[var(--fg-teal)]">
                      Reported by: {rep.reporterName || 'Anonymous Citizen'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(() => {
                      const tier =
                        rep.verificationTier ??
                        (rep.evidenceStatus === 'verified'
                          ? 'VERIFIED'
                          : rep.evidenceStatus === 'corroborated'
                          ? 'PENDING_AUDIT'
                          : 'UNVERIFIED');
                      return (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                            tier === 'VERIFIED'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : tier === 'PENDING_AUDIT'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {tier === 'VERIFIED'
                            ? 'Verified (75+)'
                            : tier === 'PENDING_AUDIT'
                            ? 'Pending Audit'
                            : 'Unverified'}
                        </span>
                      );
                    })()}
                    <StatusBadge tone={evidenceToBadgeTone(rep.evidenceStatus)} />
                  </div>
                </div>

                {rep.description && (
                  <p className="text-xs text-[var(--fg-ink)] leading-relaxed">{rep.description}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--fg-secondary)]">
                  <span>
                    Updated {formatRelativeIstTime(rep.createdAt)} • Depth:{' '}
                    {rep.depthUnknown || rep.reportedDepthCm === null || rep.reportedDepthCm === undefined
                      ? 'Unknown'
                      : `${rep.reportedDepthCm} cm`}
                  </span>

                  <div className="flex items-center gap-2">
                    {canConfirm && (
                      <AnimatedButton
                        size="sm"
                        variant="secondary"
                        loading={confirmingId === rep.id}
                        leftIcon={<ThumbsUp className="w-3.5 h-3.5" />}
                        onClick={() => handleConfirm(rep.id)}
                      >
                        I can confirm ({rep.upvotes})
                      </AnimatedButton>
                    )}
                    <AnimatedButton size="sm" variant="ghost" onClick={() => onSelectReport(rep)}>
                      Details
                    </AnimatedButton>
                  </div>
                </div>
              </article>
            );
          })}
          <p className="text-[11px] text-[var(--fg-secondary)]">
            I can confirm is only for conditions you personally observed.
          </p>
        </div>
      )}
    </div>
  );
}
